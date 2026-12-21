import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { readRequestKey } from "#http/requestKey.js"
import { actorOf } from "#security/auth.plugin.js"
import { dropdownUserList } from "#modules/admin/dropdowns/dropdowns.schema.js"
import {
  cancelRepairReceivedNoteBody,
  createRepairReceivedNoteBody,
  listRepairReceivedNotesQuery,
  repairReceivedNote,
  repairReceivedNoteIdParams,
  repairReceivedNoteIdsQuery,
  repairReceivedNotePage,
  repairReceivedNoteSummaryList,
  reopenRepairReceivedNoteBody,
  serialLookupQuery,
  serialUnit,
  updateRepairReceivedNoteBody,
} from "./repair-received-notes.schema.js"
import {
  cancelJob,
  confirmRepair,
  createRepairReceivedNote,
  getRepairReceivedNote,
  listRepairReceivedNotes,
  listRepairReceivedNotesByIds,
  listTechnicians,
  lookUpSerial,
  reopenJob,
  updateRepairReceivedNote,
} from "./repair-received-notes.service.js"

// Each action has its own route and permission (docs/plans/after-sales.md §6).
const routes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    "/",
    {
      schema: { querystring: listRepairReceivedNotesQuery, response: { 200: repairReceivedNotePage } },
      config: { permission: "REPAIR_RECEIVED_NOTES.VIEW", cache: ["RepairReceivedNote", "RepairReceivedNoteItem", "Customer", "User"] },
    },
    (req) => listRepairReceivedNotes(req.query),
  )

  // The rows a live `repairReceivedNote` event names (GET /api/v1/events). Not cached: the event can arrive before the
  // RepairReceivedNote cache is cleared, and a cached copy would bring the old row back.
  app.get(
    "/by-ids",
    {
      schema: { querystring: repairReceivedNoteIdsQuery, response: { 200: repairReceivedNoteSummaryList } },
      config: { permission: "REPAIR_RECEIVED_NOTES.VIEW" },
    },
    (req) => listRepairReceivedNotesByIds(req.query.ids),
  )

  // For the create and edit forms; the names alone, so VIEW is enough.
  app.get(
    "/technicians",
    {
      schema: { response: { 200: dropdownUserList }, description: "The users an item can be received by (Admin → Dropdowns, TECHNICIAN)" },
      config: { permission: "REPAIR_RECEIVED_NOTES.VIEW", cache: ["UserDropdown", "UserDropdownUser", "UserDropdownRole", "User"] },
    },
    () => listTechnicians(),
  )

  app.get(
    "/serial-lookup",
    {
      schema: {
        querystring: serialLookupQuery,
        response: { 200: serialUnit },
        description:
          "The unit a serial (or one of its accessories' serials) belongs to, with the invoice and customer it was sold to and " +
          "its warranty end, so the form can fill them. 404 when the system doesn't know it (a non-GP item, or an old unit).",
      },
      config: {
        permission: "REPAIR_RECEIVED_NOTES.VIEW",
        cache: ["SerialItem", "SerialItemAccessory", "Product", "Invoice", "InvoiceItem", "Customer"],
      },
    },
    (req) => lookUpSerial(req.query.serialNumber),
  )

  app.get(
    "/:id",
    {
      schema: { params: repairReceivedNoteIdParams, response: { 200: repairReceivedNote } },
      config: {
        permission: "REPAIR_RECEIVED_NOTES.VIEW",
        cache: [
          "RepairReceivedNote",
          "RepairReceivedNoteItem",
          "Repair",
          "RepairJobEvent",
          "Customer",
          "User",
          "Product",
          "SerialItem",
          "Invoice",
          "InvoiceItem",
        ],
      },
    },
    (req) => getRepairReceivedNote(req.params.id),
  )

  app.post(
    "/",
    {
      schema: {
        body: createRepairReceivedNoteBody,
        response: { 201: repairReceivedNote },
        description:
          "Saved as received. A GP item needs `customerId`; a non-GP item (`isNonGp`) the typed `customerName` and " +
          "`customerPhone` and no `oldInvoiceId`. `receivedById` must be a technician. An item's serial the system knows " +
          "links its unit and sets its product (400 if another product was picked); 409 `ITEM_ALREADY_IN_REPAIR` when the " +
          "unit is on another open note.",
      },
      config: { permission: "REPAIR_RECEIVED_NOTES.CREATE" },
    },
    async (req, reply) => reply.status(201).send(await createRepairReceivedNote(req.body, actorOf(req), readRequestKey(req.headers))),
  )

  app.patch(
    "/:id",
    {
      schema: {
        params: repairReceivedNoteIdParams,
        body: updateRepairReceivedNoteBody,
        response: { 200: repairReceivedNote },
        description:
          "Received only (409 `REPAIR_RECEIVED_NOTE_STATUS`). `items` replaces every item. Switching between GP and " +
          "non-GP sends the other kind's customer fields as null; the rules are as on create.",
      },
      config: { permission: "REPAIR_RECEIVED_NOTES.EDIT" },
    },
    (req) => updateRepairReceivedNote(req.params.id, req.body, actorOf(req)),
  )

  app.post(
    "/:id/confirm",
    {
      schema: {
        params: repairReceivedNoteIdParams,
        response: { 200: repairReceivedNote },
        description: "Confirm Repair: received → repairConfirmed (409 `REPAIR_RECEIVED_NOTE_STATUS` otherwise).",
      },
      config: { permission: "REPAIR_RECEIVED_NOTES.CONFIRM" },
    },
    (req) => confirmRepair(req.params.id, actorOf(req)),
  )

  app.post(
    "/:id/cancel",
    {
      schema: {
        params: repairReceivedNoteIdParams,
        body: cancelRepairReceivedNoteBody,
        response: { 200: repairReceivedNote },
        description:
          "Cancels the whole repair job, with a reason (409 `REPAIR_RECEIVED_NOTE_STATUS` when already cancelled or issued; " +
          "409 `REPAIR_INVOICED` while its repair has an invoice that isn't cancelled): the note and its repair. A completed " +
          "repair's used parts come back on hand (that needs `REPAIR_RECEIVED_NOTES.CANCEL_COMPLETED` too: 403), then every " +
          "held part is available again and its scanned units are freed.",
      },
      config: { permission: "REPAIR_RECEIVED_NOTES.CANCEL" },
    },
    (req) => cancelJob(req.params.id, req.body.reason, actorOf(req), req.user.permissions),
  )

  app.post(
    "/:id/reopen",
    {
      schema: {
        params: repairReceivedNoteIdParams,
        body: reopenRepairReceivedNoteBody,
        response: { 200: repairReceivedNote },
        description:
          "Cancelled only (409 `REPAIR_RECEIVED_NOTE_STATUS`), with a reason: the job goes back to the step it was " +
          "cancelled at; one with a repair comes back with the repair in progress, its parts held again (409 " +
          "`NOT_ENOUGH_STOCK` when one was sold meanwhile) and its serial units to scan again. 409 `ITEM_ALREADY_IN_REPAIR` " +
          "when the item was taken in on another note meanwhile.",
      },
      config: { permission: "REPAIR_RECEIVED_NOTES.REOPEN" },
    },
    (req) => reopenJob(req.params.id, req.body.reason, actorOf(req)),
  )
}

export default routes
