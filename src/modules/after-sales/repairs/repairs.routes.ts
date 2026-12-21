import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { readRequestKey } from "#http/requestKey.js"
import { actorOf } from "#security/auth.plugin.js"
import { dropdownUserList } from "#modules/admin/dropdowns/dropdowns.schema.js"
import {
  createRepairBody,
  listRepairsQuery,
  reopenRepairBody,
  repair,
  repairIdParams,
  repairIdsQuery,
  repairPage,
  repairSerialParams,
  repairSummaryList,
  scannedRepairUnit,
  scanRepairSerialBody,
  updateRepairBody,
} from "./repairs.schema.js"
import {
  completeRepair,
  createRepair,
  getRepair,
  listRepairs,
  listRepairsByIds,
  listTechnicians,
  releaseRepairSerial,
  reopenRepair,
  scanRepairSerial,
  updateRepair,
} from "./repairs.service.js"

// Each action has its own route and permission (docs/plans/after-sales.md §6). Cancelling and reopening the whole job
// are the repair received note's (POST /repair-received-notes/:id/cancel and /reopen).
const routes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    "/",
    {
      schema: { querystring: listRepairsQuery, response: { 200: repairPage } },
      config: { permission: "REPAIRS.VIEW", cache: ["Repair", "RepairReceivedNote", "RepairReceivedNoteItem", "Customer", "User"] },
    },
    (req) => listRepairs(req.query),
  )

  // The rows a live `repair` event names (GET /api/v1/events). Not cached: the event can arrive before the Repair cache
  // is cleared, and a cached copy would bring the old row back.
  app.get(
    "/by-ids",
    { schema: { querystring: repairIdsQuery, response: { 200: repairSummaryList } }, config: { permission: "REPAIRS.VIEW" } },
    (req) => listRepairsByIds(req.query.ids),
  )

  // For the create and edit forms; the names alone, so VIEW is enough.
  app.get(
    "/technicians",
    {
      schema: { response: { 200: dropdownUserList }, description: "The users a repair can be done by (Admin → Dropdowns, TECHNICIAN)" },
      config: { permission: "REPAIRS.VIEW", cache: ["UserDropdown", "UserDropdownUser", "UserDropdownRole", "User"] },
    },
    () => listTechnicians(),
  )

  app.get(
    "/:id",
    {
      schema: { params: repairIdParams, response: { 200: repair } },
      config: {
        permission: "REPAIRS.VIEW",
        cache: [
          "Repair",
          "RepairPart",
          "RepairSerialItem",
          "RepairJobEvent",
          "RepairReceivedNote",
          "RepairReceivedNoteItem",
          "Customer",
          "User",
          "Product",
          "Warehouse",
          "SerialItem",
          "Invoice",
        ],
      },
    },
    (req) => getRepair(req.params.id),
  )

  app.post(
    "/",
    {
      schema: {
        body: createRepairBody,
        response: { 201: repair },
        description:
          "The repair of a repair received note confirmed for repair (409 `REPAIR_RECEIVED_NOTE_STATUS` otherwise; 409 " +
          "`REPAIR_EXISTS` when it already has one, cancelled or not: reopen its job instead). `technicianId` must be a " +
          "technician. Its parts are held (committed); 409 `NOT_ENOUGH_STOCK` when a warehouse hasn't that many free or " +
          "the product hasn't that many available. A non-GP repair's `serviceCharge` of 0 needs `REPAIRS.NO_CHARGE` (403). " +
          "The note becomes repairCreated.",
      },
      config: { permission: "REPAIRS.CREATE" },
    },
    async (req, reply) => reply.status(201).send(await createRepair(req.body, actorOf(req), req.user.permissions, readRequestKey(req.headers))),
  )

  app.patch(
    "/:id",
    {
      schema: {
        params: repairIdParams,
        body: updateRepairBody,
        response: { 200: repair },
        description:
          "In progress only (409 `REPAIR_STATUS`). `parts` replaces every part: added or increased ones are held (checked " +
          "as on create), decreased or removed ones given back; units scanned for a part that no longer fits them (gone, " +
          "fewer units) are taken off. Setting a non-GP repair's `serviceCharge` to 0 needs " +
          "`REPAIRS.NO_CHARGE` (403).",
      },
      config: { permission: "REPAIRS.EDIT" },
    },
    (req) => updateRepair(req.params.id, req.body, actorOf(req), req.user.permissions),
  )

  app.post(
    "/:id/serials",
    {
      schema: {
        params: repairIdParams,
        body: scanRepairSerialBody,
        response: { 200: scannedRepairUnit },
        description:
          "In progress only. Scans a unit (its serial or an accessory's) for a part: held for the repair, still in stock. " +
          "Serial-tracked parts need one per unit before Complete, quantity-tracked ones may have some. 404 `SERIAL_NOT_FOUND` " +
          "when no unit has it: send it again with `newSerialProductId` to register it as a new serial of that part " +
          "(409 `NO_STOCK_WITHOUT_SERIAL` when all the product's stock has serials). 409 `SERIAL_NOT_AVAILABLE` with the " +
          "reason (not a part of this repair, already scanned, held for another repair or on an invoice, not in stock, all scanned).",
      },
      config: { permission: "REPAIRS.EDIT" },
    },
    (req) => scanRepairSerial(req.params.id, req.body, actorOf(req)),
  )

  app.delete(
    "/:id/serials/:serialItemId",
    {
      schema: { params: repairSerialParams, description: "In progress only. Takes a scanned unit off (a wrong scan)." },
      config: { permission: "REPAIRS.EDIT" },
    },
    async (req, reply) => {
      await releaseRepairSerial(req.params.id, req.params.serialItemId, actorOf(req))
      return reply.status(204).send()
    },
  )

  app.post(
    "/:id/complete",
    {
      schema: {
        params: repairIdParams,
        response: { 200: repair },
        description:
          "In progress only (409 `REPAIR_STATUS`). Needs the service charge (400) and a unit scanned for every unit of each " +
          "serial-tracked part (409 `SERIALS_MISSING`). The parts leave their warehouses (409 `NOT_ENOUGH_STOCK` when one " +
          "hasn't them), the units become usedForRepair, and the note becomes repairCompleted.",
      },
      config: { permission: "REPAIRS.COMPLETE" },
    },
    (req) => completeRepair(req.params.id, actorOf(req)),
  )

  app.post(
    "/:id/reopen",
    {
      schema: {
        params: repairIdParams,
        body: reopenRepairBody,
        response: { 200: repair },
        description:
          "Completed only (409 `REPAIR_STATUS`; 409 `REPAIR_INVOICED` while it has an invoice that isn't cancelled), with a reason: back in progress. Its used parts come back on hand, held " +
          "for it, and its units back in stock, still scanned for it. The note becomes repairCreated.",
      },
      config: { permission: "REPAIRS.REOPEN" },
    },
    (req) => reopenRepair(req.params.id, req.body.reason, actorOf(req)),
  )
}

export default routes
