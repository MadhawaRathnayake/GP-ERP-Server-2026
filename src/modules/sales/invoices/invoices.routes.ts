import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { readRequestKey } from "#http/requestKey.js"
import { actorOf } from "#security/auth.plugin.js"
import { dropdownUserList } from "#modules/admin/dropdowns/dropdowns.schema.js"
import { rejectBody } from "#modules/admin/approvals/approvals.schema.js"
import {
  cancelInvoiceBody,
  createDirectInvoiceBody,
  createInvoiceBody,
  findInvoicesQuery,
  foundInvoices,
  invoice,
  invoiceIdParams,
  invoiceIdsQuery,
  invoicePage,
  invoiceSerialParams,
  invoiceSummaryList,
  listInvoicesQuery,
  scanSerialBody,
  scanSerialResult,
  setItemPreparerBody,
  updateInvoiceBody,
} from "./invoices.schema.js"
import { assertMayFindInvoices, FIND_INVOICE_PERMISSIONS, findInvoices } from "./invoices.service.find.js"
import { releaseSerial, scanSerial } from "./invoices.service.serials.js"
import {
  approveCancel,
  cancelInvoice,
  clearCancelRequest,
  createDirectInvoice,
  createInvoice,
  finalizeInvoice,
  getInvoice,
  listInvoices,
  listInvoicesByIds,
  listItemPreparers,
  listSalesManagers,
  makeNewDeliveryNote,
  setItemPreparer,
  updateInvoice,
} from "./invoices.service.js"

// Each action has its own route and permission, because each has side effects (numbers, stock, the quotation).
const routes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    "/",
    {
      schema: { querystring: listInvoicesQuery, response: { 200: invoicePage } },
      config: { permission: "INVOICES.VIEW", cache: ["Invoice", "Quotation", "Customer", "User"] },
    },
    (req) => listInvoices(req.query),
  )

  // The rows a live `invoice` event names (GET /api/v1/events), so a client keeping the whole list reloads only those.
  // Not cached: the event can arrive before the Invoice cache is cleared, and a cached copy would bring the old row back.
  app.get(
    "/by-ids",
    {
      schema: { querystring: invoiceIdsQuery, response: { 200: invoiceSummaryList } },
      config: { permission: "INVOICES.VIEW" },
    },
    (req) => listInvoicesByIds(req.query.ids),
  )

  // For the sales manager dropdown of an invoice made without a quotation (Admin → Dropdowns).
  app.get(
    "/sales-managers",
    {
      schema: { response: { 200: dropdownUserList } },
      config: { permission: "INVOICES.CREATE_DIRECT", cache: ["UserDropdown", "UserDropdownUser", "UserDropdownRole", "User"] },
    },
    () => listSalesManagers(),
  )

  // For the item preparer dropdown of a draft (Admin → Dropdowns).
  app.get(
    "/item-preparers",
    {
      schema: { response: { 200: dropdownUserList } },
      config: { permission: "INVOICES.SET_PREPARER", cache: ["UserDropdown", "UserDropdownUser", "UserDropdownRole", "User"] },
    },
    () => listItemPreparers(),
  )

  // The invoice an item was sold on, for the screens that take an item back. Its permission is any of several (checked
  // in the handler), so it isn't cached: the route cache answers before the handler runs.
  app.get(
    "/find",
    {
      schema: {
        querystring: findInvoicesQuery,
        response: { 200: foundInvoices },
        description:
          "Finalized invoices of a sale (not repair invoices) matching every detail given, newest first, each with its lines and the units sold on it. " +
          `Needs one of ${FIND_INVOICE_PERMISSIONS.join(", ")}.`,
      },
    },
    (req) => {
      assertMayFindInvoices(req.user.permissions)
      return findInvoices(req.query)
    },
  )

  app.get(
    "/:id",
    {
      schema: {
        params: invoiceIdParams,
        response: { 200: invoice },
        description:
          "409 `REPAIR_INVOICE` / `WARRANTY_INVOICE` for a repair's or warranty claim's invoice: open it with GET " +
          "/repair-invoices/:id or /warranty-invoices/:id.",
      },
      config: {
        permission: "INVOICES.VIEW",
        cache: [
          "Invoice",
          "InvoiceItem",
          "InvoiceSerialItem",
          "SerialItem",
          "SerialItemAccessory",
          "Accessory",
          "Quotation",
          "QuotationItem",
          "Customer",
          "User",
          "Product",
          "DeliveryNote",
          "Approval",
        ],
      },
    },
    (req) => getInvoice(req.params.id),
  )

  app.post(
    "/",
    {
      schema: {
        body: createInvoiceBody,
        response: { 201: invoice },
        description:
          "A draft invoice for a payment- or credit-confirmed quotation, which becomes invoiceCreated. 409 " +
          "`INVOICE_EXISTS`, `QUOTATION_NOT_CONFIRMED`, or `INSUFFICIENT_STOCK` (with the lines in `details`).",
      },
      config: { permission: "INVOICES.CREATE" },
    },
    async (req, reply) => reply.status(201).send(await createInvoice(req.body, actorOf(req), readRequestKey(req.headers))),
  )

  app.post(
    "/direct",
    {
      schema: { body: createDirectInvoiceBody, response: { 201: invoice }, description: "A draft invoice without a quotation." },
      config: { permission: "INVOICES.CREATE_DIRECT" },
    },
    async (req, reply) => reply.status(201).send(await createDirectInvoice(req.body, actorOf(req), readRequestKey(req.headers))),
  )

  app.patch(
    "/:id",
    {
      schema: {
        params: invoiceIdParams,
        body: updateInvoiceBody,
        response: { 200: invoice },
        description: "Drafts only (409 `INVOICE_NOT_DRAFT`). `items` replaces every line.",
      },
      config: { permission: "INVOICES.EDIT" },
    },
    (req) => updateInvoice(req.params.id, req.body, actorOf(req)),
  )

  app.post(
    "/:id/finalize",
    {
      schema: {
        params: invoiceIdParams,
        response: { 200: invoice },
        description:
          "Gives the invoice number, commits the stock (no longer available; it leaves the warehouse when the delivery note is issued), sells the scanned units, starts each line's " +
          "warranty and, for sales and warranty invoices, makes a draft delivery note. 409 `INSUFFICIENT_STOCK`, " +
          "409 `SERIALS_MISSING` (a serial-tracked line without all its units scanned), `ITEM_PREPARER_REQUIRED` (a sale " +
          "that isn't prepared), `INVOICE_CANCEL_REQUESTED`.",
      },
      config: { permission: "INVOICES.FINALIZE" },
    },
    (req) => finalizeInvoice(req.params.id, actorOf(req)),
  )

  app.post(
    "/:id/item-preparer",
    {
      schema: {
        params: invoiceIdParams,
        body: setItemPreparerBody,
        response: { 200: invoice },
        description:
          "Sets or changes who prepared the goods, which makes the invoice prepared. Drafts and prepared ones only (409 " +
          "`INVOICE_NOT_DRAFT`, `INVOICE_CANCEL_REQUESTED`); every serial-tracked unit must be scanned (409 `SERIALS_MISSING`).",
      },
      config: { permission: "INVOICES.SET_PREPARER" },
    },
    (req) => setItemPreparer(req.params.id, req.body.userId, actorOf(req)),
  )

  app.post(
    "/:id/cancel",
    {
      schema: {
        params: invoiceIdParams,
        body: cancelInvoiceBody,
        response: { 200: invoice },
        description:
          "A draft or prepared invoice is cancelled at once (cancelled / cancelledAfterPrepared) and its scanned units released. " +
          "A finalized one only once its delivery note is cancelled (409 `DELIVERY_NOTE_NOT_CANCELLED`): when invoice " +
          "cancellations need approval (Admin → Approvals), this only asks (409 `INVOICE_CANCEL_REQUESTED` when already " +
          "asked); otherwise it is cancelled at once (needs `INVOICES.CANCEL_FINALIZED`, 403), its committed stock and sold " +
          "units come back. The quotation never changes.",
      },
      config: { permission: "INVOICES.CANCEL" },
    },
    (req) => cancelInvoice(req.params.id, req.body.reason, actorOf(req), req.user.permissions),
  )

  app.post(
    "/:id/cancel/approve",
    {
      schema: {
        params: invoiceIdParams,
        response: { 200: invoice },
        description:
          "Cancels the invoice as its waiting request asks (409 `NO_CANCEL_REQUEST`). A finalized one also needs " +
          "`INVOICES.CANCEL_FINALIZED` (403).",
      },
      config: { permission: "INVOICES.APPROVE_CANCEL" },
    },
    (req) => approveCancel(req.params.id, actorOf(req), req.user.permissions),
  )

  app.post(
    "/:id/cancel/reject",
    {
      schema: {
        params: invoiceIdParams,
        body: rejectBody,
        response: { 200: invoice },
        description: "Refuses the waiting request, with a reason; the invoice stays as it is. 409 `NO_CANCEL_REQUEST`.",
      },
      config: { permission: "INVOICES.REJECT_CANCEL" },
    },
    (req) => clearCancelRequest(req.params.id, actorOf(req), { reject: req.body.reason }),
  )

  app.post(
    "/:id/cancel/withdraw",
    {
      schema: {
        params: invoiceIdParams,
        response: { 200: invoice },
        description: "Takes back the waiting request; only the one who asked (403 `NOT_CANCEL_REQUESTER`). 409 `NO_CANCEL_REQUEST`.",
      },
      config: { permission: "INVOICES.CANCEL" },
    },
    (req) => clearCancelRequest(req.params.id, actorOf(req), "withdraw"),
  )

  app.post(
    "/:id/delivery-note",
    {
      schema: {
        params: invoiceIdParams,
        response: { 200: invoice },
        description:
          "Makes a new draft delivery note for a finalized invoice whose note was cancelled; nothing moves and the invoice's " +
          "status doesn't change. 409 `INVOICE_NOT_FINALIZED`, `DELIVERY_NOTE_EXISTS`, `INVOICE_CANCEL_REQUESTED`, `INVOICE_IMPORTED`.",
      },
      config: { permission: "INVOICES.CREATE_DELIVERY_NOTE" },
    },
    (req) => makeNewDeliveryNote(req.params.id, actorOf(req)),
  )

  app.post(
    "/:id/serials/scan",
    {
      schema: {
        params: invoiceIdParams,
        body: scanSerialBody,
        response: { 200: scanSerialResult },
        description:
          "Drafts only: picks the scanned unit (or a pallet's units) in `warehouseId` for its line. 404 `SERIAL_NOT_FOUND`, 409 " +
          "`SERIAL_NOT_AVAILABLE` with the reason (the invoice's units are in another warehouse, another product, already scanned, " +
          "on another invoice, not in stock, in another warehouse, line full).",
      },
      config: { permission: "INVOICES.ADD_SERIALS" },
    },
    (req) => scanSerial(req.params.id, req.body, actorOf(req)),
  )

  app.delete(
    "/:id/serials/:serialItemId",
    {
      schema: { params: invoiceSerialParams, description: "Drafts only: takes a scanned unit off (a wrong scan)" },
      config: { permission: "INVOICES.ADD_SERIALS" },
    },
    async (req, reply) => {
      await releaseSerial(req.params.id, req.params.serialItemId, actorOf(req))
      return reply.status(204).send()
    },
  )
}

export default routes
