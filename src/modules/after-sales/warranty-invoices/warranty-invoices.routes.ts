import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { readRequestKey } from "#http/requestKey.js"
import { actorOf } from "#security/auth.plugin.js"
import { invoiceSerialParams, scanSerialBody, scanSerialResult } from "#modules/sales/invoices/invoices.schema.js"
import {
  cancelWarrantyInvoiceBody,
  createWarrantyInvoiceBody,
  listWarrantyInvoicesQuery,
  updateWarrantyInvoiceBody,
  warrantyInvoice,
  warrantyInvoiceIdParams,
  warrantyInvoiceIdsQuery,
  warrantyInvoicePage,
  warrantyInvoiceSummaryList,
} from "./warranty-invoices.schema.js"
import {
  cancelWarrantyInvoice,
  confirmWarrantyInvoice,
  createWarrantyInvoice,
  finalizeWarrantyInvoice,
  getWarrantyInvoice,
  listWarrantyInvoices,
  listWarrantyInvoicesByIds,
  releaseWarrantyInvoiceSerial,
  scanWarrantyInvoiceSerial,
  undoWarrantyInvoiceConfirmation,
  updateWarrantyInvoice,
} from "./warranty-invoices.service.js"

// Each action has its own route and permission (docs/plans/after-sales.md D26). A warranty invoice is an `Invoice` with
// its own live event (`warrantyInvoice`, GET /api/v1/events, warranty-invoices.events.ts); /invoices/… refuse or leave
// it out. Its delivery note is a normal one (/delivery-notes), whose issuing issues the claim.
const routes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    "/",
    {
      schema: { querystring: listWarrantyInvoicesQuery, response: { 200: warrantyInvoicePage } },
      config: { permission: "WARRANTY_INVOICES.VIEW", cache: ["Invoice", "Customer", "Troubleshoot", "User"] },
    },
    (req) => listWarrantyInvoices(req.query),
  )

  // The rows a live `warrantyInvoice` event names. Not cached: the event can arrive before the Invoice cache is cleared,
  // and a cached copy would bring the old row back.
  app.get(
    "/by-ids",
    {
      schema: { querystring: warrantyInvoiceIdsQuery, response: { 200: warrantyInvoiceSummaryList } },
      config: { permission: "WARRANTY_INVOICES.VIEW" },
    },
    (req) => listWarrantyInvoicesByIds(req.query.ids),
  )

  app.get(
    "/:id",
    {
      schema: { params: warrantyInvoiceIdParams, response: { 200: warrantyInvoice } },
      config: {
        permission: "WARRANTY_INVOICES.VIEW",
        cache: [
          "Invoice",
          "InvoiceItem",
          "InvoiceSerialItem",
          "SerialItem",
          "SerialItemAccessory",
          "Accessory",
          "Customer",
          "Product",
          "Troubleshoot",
          "DeliveryNote",
          "User",
        ],
      },
    },
    (req) => getWarrantyInvoice(req.params.id),
  )

  app.post(
    "/",
    {
      schema: {
        body: createWarrantyInvoiceBody,
        response: { 201: warrantyInvoice },
        description:
          "A draft invoice for a troubleshoot confirmed for replacement, emailed or not (409 `TROUBLESHOOT_STATUS` otherwise; 409 `WARRANTY_INVOICE_EXISTS` " +
          "when it has one that isn't cancelled). Its lines are the replacement products at 0.00, each with the warranty " +
          "the unit gets (400 with the reason when a choice can't be had: the rest needs a faulty unit's warranty that " +
          "hasn't ended, full a product with a warranty, other and none a reason; 409 `INSUFFICIENT_STOCK`). The fee is " +
          "the claim's unless `fee` is sent, with VAT unless `addVat` is false; another fee or no VAT needs " +
          "`WARRANTY_INVOICES.CHANGE_FEE` (403). The customer is a GP claim's own; a non-GP " +
          "claim needs `customerId`. Also saves the claim's two ticks.",
      },
      config: { permission: "WARRANTY_INVOICES.CREATE" },
    },
    async (req, reply) => reply.status(201).send(await createWarrantyInvoice(req.body, actorOf(req), req.user.permissions, readRequestKey(req.headers))),
  )

  app.patch(
    "/:id",
    {
      schema: {
        params: warrantyInvoiceIdParams,
        body: updateWarrantyInvoiceBody,
        response: { 200: warrantyInvoice },
        description:
          "Drafts only (409 `WARRANTY_INVOICE_STATUS`; a confirmed one is undone first). Sending `lines` replaces every " +
          "line (scanned units beyond the new lines are taken off); sending `fee` or `addVat` prices the fee again with " +
          "the current VAT rate. Changing the fee or its VAT needs `WARRANTY_INVOICES.CHANGE_FEE` (403); sending the " +
          "ones it has isn't a change.",
      },
      config: { permission: "WARRANTY_INVOICES.EDIT" },
    },
    (req) => updateWarrantyInvoice(req.params.id, req.body, actorOf(req), req.user.permissions),
  )

  app.post(
    "/:id/confirm-payment",
    {
      schema: {
        params: warrantyInvoiceIdParams,
        response: { 200: warrantyInvoice },
        description:
          "A draft with a fee, paid with a method other than Credit, becomes paymentConfirmed (409 " +
          "`WARRANTY_INVOICE_STATUS`; 409 `CONFIRMATION_MISMATCH` when it is 0.00, has no payment method, or is on Credit). " +
          "Written to the claim's history.",
      },
      config: { permission: "WARRANTY_INVOICES.CONFIRM_PAYMENT" },
    },
    (req) => confirmWarrantyInvoice(req.params.id, "payment", actorOf(req)),
  )

  app.post(
    "/:id/confirm-credit",
    {
      schema: {
        params: warrantyInvoiceIdParams,
        response: { 200: warrantyInvoice },
        description:
          "A draft with a fee whose payment method is Credit becomes creditConfirmed (409 `WARRANTY_INVOICE_STATUS`, " +
          "`CONFIRMATION_MISMATCH`). Written to the claim's history.",
      },
      config: { permission: "WARRANTY_INVOICES.CONFIRM_CREDIT" },
    },
    (req) => confirmWarrantyInvoice(req.params.id, "credit", actorOf(req)),
  )

  app.post(
    "/:id/undo-confirmation",
    {
      schema: {
        params: warrantyInvoiceIdParams,
        response: { 200: warrantyInvoice },
        description: "A payment or credit confirmed invoice back to draft (409 `WARRANTY_INVOICE_STATUS`). Written to the claim's history.",
      },
      config: { permission: "WARRANTY_INVOICES.UNDO_CONFIRMATION" },
    },
    (req) => undoWarrantyInvoiceConfirmation(req.params.id, actorOf(req)),
  )

  app.post(
    "/:id/finalize",
    {
      schema: {
        params: warrantyInvoiceIdParams,
        response: { 200: warrantyInvoice },
        description:
          "A 0.00 draft, or one with a fee once its payment or credit is confirmed (409 `WARRANTY_INVOICE_STATUS`); the " +
          "claim must be emailed (409 `TROUBLESHOOT_STATUS`). Every serial-tracked line needs its units scanned (409 " +
          "`SERIALS_MISSING`); they are sold on it and their stock committed (409 `INSUFFICIENT_STOCK`). Each line's " +
          "warranty starts as its choice says (409 `WARRANTY_CHOICE` when the rest of the faulty unit's warranty has run " +
          "out meanwhile). Makes its delivery note; the claim becomes invoiced, and issued when that note is issued.",
      },
      config: { permission: "WARRANTY_INVOICES.FINALIZE" },
    },
    (req) => finalizeWarrantyInvoice(req.params.id, actorOf(req)),
  )

  app.post(
    "/:id/cancel",
    {
      schema: {
        params: warrantyInvoiceIdParams,
        body: cancelWarrantyInvoiceBody,
        response: { 200: warrantyInvoice },
        description:
          "With a reason, kept in the claim's history (409 `WARRANTY_INVOICE_STATUS` when already cancelled). A draft or " +
          "confirmed one becomes cancelled (its scanned units are released). A finalized one becomes " +
          "cancelledAfterFinalized (Reverse issue, also needs `WARRANTY_INVOICES.REVERSE_ISSUE`: 403): its stock and units come back (into the warehouse its delivery note " +
          "issued them from, if it was issued), its delivery note is cancelled, the faulty unit is no longer replaced, " +
          "and the claim goes back to emailSent, or replacementConfirmed if it was never emailed.",
      },
      config: { permission: "WARRANTY_INVOICES.CANCEL" },
    },
    (req) => cancelWarrantyInvoice(req.params.id, req.body.reason, actorOf(req), req.user.permissions),
  )

  app.post(
    "/:id/serials/scan",
    {
      schema: {
        params: warrantyInvoiceIdParams,
        body: scanSerialBody,
        response: { 200: scanSerialResult },
        description:
          "Drafts only: picks the scanned replacement unit (or a pallet's units) in `warehouseId` for its line, as " +
          "`POST /invoices/:id/serials/scan` does for other invoices. 404 `SERIAL_NOT_FOUND`, 409 `SERIAL_NOT_AVAILABLE` " +
          "with the reason.",
      },
      config: { permission: "WARRANTY_INVOICES.ADD_SERIALS" },
    },
    (req) => scanWarrantyInvoiceSerial(req.params.id, req.body, actorOf(req)),
  )

  app.delete(
    "/:id/serials/:serialItemId",
    {
      schema: { params: invoiceSerialParams, description: "Drafts only: takes a scanned unit off (a wrong scan)" },
      config: { permission: "WARRANTY_INVOICES.ADD_SERIALS" },
    },
    async (req, reply) => {
      await releaseWarrantyInvoiceSerial(req.params.id, req.params.serialItemId, actorOf(req))
      return reply.status(204).send()
    },
  )
}

export default routes
