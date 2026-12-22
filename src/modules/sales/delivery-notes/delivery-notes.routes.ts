import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { actorOf } from "#security/auth.plugin.js"
import { dropdownUserList } from "#modules/admin/dropdowns/dropdowns.schema.js"
import {
  cancelDeliveryNoteBody,
  deliveryNote,
  deliveryNoteIdParams,
  deliveryNoteIdsQuery,
  deliveryNotePage,
  deliveryNoteSummaryList,
  listDeliveryNotesQuery,
  setDispatchBody,
  setItemIssuerBody,
  setItemVerifierBody,
} from "./delivery-notes.schema.js"
import {
  cancelDeliveryNote,
  confirmDelivered,
  getDeliveryNote,
  listDeliveryNotes,
  listDeliveryNotesByIds,
  listItemIssuers,
  listItemVerifiers,
  setDispatch,
  setItemIssuer,
  setItemVerifier,
} from "./delivery-notes.service.js"

// Notes are made by their invoice (finalize, or a new note after a cancelled one), so there's no create or delete here.
const routes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    "/",
    {
      schema: { querystring: listDeliveryNotesQuery, response: { 200: deliveryNotePage } },
      config: { permission: "DELIVERY_NOTES.VIEW", cache: ["DeliveryNote", "Invoice", "Customer", "User"] },
    },
    (req) => listDeliveryNotes(req.query),
  )

  // The rows a live `deliveryNote` event names (GET /api/v1/events), so a client keeping the whole list reloads only those.
  // Not cached: the event can arrive before the DeliveryNote cache is cleared, and a cached copy would bring the old row back.
  app.get(
    "/by-ids",
    {
      schema: { querystring: deliveryNoteIdsQuery, response: { 200: deliveryNoteSummaryList } },
      config: { permission: "DELIVERY_NOTES.VIEW" },
    },
    (req) => listDeliveryNotesByIds(req.query.ids),
  )

  // For the item verifier and item issuer dropdowns (Admin → Dropdowns).
  app.get(
    "/item-verifiers",
    {
      schema: { response: { 200: dropdownUserList } },
      config: { permission: "DELIVERY_NOTES.SET_VERIFIER", cache: ["UserDropdown", "UserDropdownUser", "UserDropdownRole", "User"] },
    },
    () => listItemVerifiers(),
  )

  app.get(
    "/item-issuers",
    {
      schema: { response: { 200: dropdownUserList } },
      config: { permission: "DELIVERY_NOTES.SET_ISSUER", cache: ["UserDropdown", "UserDropdownUser", "UserDropdownRole", "User"] },
    },
    () => listItemIssuers(),
  )

  app.get(
    "/:id",
    {
      schema: { params: deliveryNoteIdParams, response: { 200: deliveryNote } },
      config: {
        permission: "DELIVERY_NOTES.VIEW",
        cache: ["DeliveryNote", "Invoice", "InvoiceItem", "InvoiceSerialItem", "SerialItem", "SerialItemAccessory", "Accessory", "Customer", "User", "Product"],
      },
    },
    (req) => getDeliveryNote(req.params.id),
  )

  app.post(
    "/:id/verifier",
    {
      schema: {
        params: deliveryNoteIdParams,
        body: setItemVerifierBody,
        response: { 200: deliveryNote },
        description:
          "Sets or changes the item verifier and the warehouse the goods leave from. Drafts only (409 `DELIVERY_NOTE_NOT_DRAFT`). " +
          "409 `NOT_ENOUGH_STOCK` when the warehouse doesn't hold the goods.",
      },
      config: { permission: "DELIVERY_NOTES.SET_VERIFIER" },
    },
    (req) => setItemVerifier(req.params.id, req.body, actorOf(req)),
  )

  app.post(
    "/:id/issuer",
    {
      schema: {
        params: deliveryNoteIdParams,
        body: setItemIssuerBody,
        response: { 200: deliveryNote },
        description:
          "Adds the item issuer and issues the note: the invoice's goods and units leave the note's warehouse. 409 " +
          "`DELIVERY_NOTE_NOT_DRAFT`, `ITEM_VERIFIER_REQUIRED`, `DELIVERY_NOTE_WAREHOUSE_REQUIRED`, `SAME_VERIFIER_AND_ISSUER` " +
          "(the verifier, where the warehouse's `separateVerifierAndIssuer` is on), " +
          "`NOT_ENOUGH_STOCK`.",
      },
      config: { permission: "DELIVERY_NOTES.SET_ISSUER" },
    },
    (req) => setItemIssuer(req.params.id, req.body.userId, actorOf(req)),
  )

  app.post(
    "/:id/dispatch",
    {
      schema: {
        params: deliveryNoteIdParams,
        body: setDispatchBody,
        response: { 200: deliveryNote },
        description:
          "Sets or changes the dispatch date and delivery method. Issued notes only (409 `DELIVERY_NOTE_NOT_ISSUED`); " +
          "400 when the date isn't within a year of today.",
      },
      config: { permission: "DELIVERY_NOTES.SET_DISPATCH" },
    },
    (req) => setDispatch(req.params.id, req.body, actorOf(req)),
  )

  app.post(
    "/:id/delivered",
    {
      schema: {
        params: deliveryNoteIdParams,
        response: { 200: deliveryNote },
        description:
          "Confirms the note delivered, with when and by whom; no stock moves. Issued notes only (409 `DELIVERY_NOTE_NOT_ISSUED`).",
      },
      config: { permission: "DELIVERY_NOTES.CONFIRM_DELIVERED" },
    },
    (req) => confirmDelivered(req.params.id, actorOf(req)),
  )

  app.post(
    "/:id/cancel",
    {
      schema: {
        params: deliveryNoteIdParams,
        body: cancelDeliveryNoteBody,
        response: { 200: deliveryNote },
        description:
          "Cancels a draft note with a reason. Nothing moves: the invoice keeps its stock committed and may get a new note " +
          "(POST /invoices/:id/delivery-note). 409 `DELIVERY_NOTE_MOVED_GOODS` (issued or delivered: never cancelled), " +
          "`DELIVERY_NOTE_CANCELLED`, `WARRANTY_DELIVERY_NOTE`.",
      },
      config: { permission: "DELIVERY_NOTES.CANCEL" },
    },
    (req) => cancelDeliveryNote(req.params.id, req.body.reason, actorOf(req)),
  )
}

export default routes
