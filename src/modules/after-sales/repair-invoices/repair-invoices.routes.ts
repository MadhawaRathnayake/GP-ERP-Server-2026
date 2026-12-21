import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { readRequestKey } from "#http/requestKey.js"
import { actorOf } from "#security/auth.plugin.js"
import {
  cancelRepairInvoiceBody,
  createRepairInvoiceBody,
  listRepairInvoicesQuery,
  repairInvoice,
  repairInvoiceIdParams,
  repairInvoiceIdsQuery,
  repairInvoicePage,
  repairInvoiceSummaryList,
  updateRepairInvoiceBody,
} from "./repair-invoices.schema.js"
import {
  cancelRepairInvoice,
  confirmRepairInvoice,
  createRepairInvoice,
  finalizeRepairInvoice,
  getRepairInvoice,
  listRepairInvoices,
  listRepairInvoicesByIds,
  undoRepairInvoiceConfirmation,
  updateRepairInvoice,
} from "./repair-invoices.service.js"

// Each action has its own route and permission (docs/plans/after-sales.md §6, D22). A repair invoice is an `Invoice` with
// its own live event (`repairInvoice`, GET /api/v1/events, repair-invoices.events.ts); /invoices/… refuse or leave it out.
const routes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    "/",
    {
      schema: { querystring: listRepairInvoicesQuery, response: { 200: repairInvoicePage } },
      config: {
        permission: "REPAIR_INVOICES.VIEW",
        cache: ["Invoice", "Customer", "Repair", "RepairReceivedNote", "RepairReceivedNoteItem", "User"],
      },
    },
    (req) => listRepairInvoices(req.query),
  )

  // The rows a live `repairInvoice` event names. Not cached: the event can arrive before the Invoice cache is cleared, and a
  // cached copy would bring the old row back.
  app.get(
    "/by-ids",
    {
      schema: { querystring: repairInvoiceIdsQuery, response: { 200: repairInvoiceSummaryList } },
      config: { permission: "REPAIR_INVOICES.VIEW" },
    },
    (req) => listRepairInvoicesByIds(req.query.ids),
  )

  app.get(
    "/:id",
    {
      schema: { params: repairInvoiceIdParams, response: { 200: repairInvoice } },
      config: {
        permission: "REPAIR_INVOICES.VIEW",
        cache: ["Invoice", "InvoiceItem", "Customer", "Product", "Repair", "RepairSerialItem", "SerialItem", "RepairReceivedNote", "RepairReceivedNoteItem", "User"],
      },
    },
    (req) => getRepairInvoice(req.params.id),
  )

  app.post(
    "/",
    {
      schema: {
        body: createRepairInvoiceBody,
        response: { 201: repairInvoice },
        description:
          "A draft invoice for a completed repair (409 `REPAIR_STATUS` otherwise; 409 `REPAIR_INVOICE_EXISTS` when it has " +
          "one that isn't cancelled). One line per spare part, priced from the product unless `prices` says otherwise, " +
          "no discounts, plus the repair's service charge unless `serviceCharge` is sent, each with VAT. The customer is " +
          "the note's unless `customerId` is sent (required for a non-GP item: 400). Other prices or another charge need " +
          "`REPAIR_INVOICES.CHANGE_PRICES` (403). Moves no stock.",
      },
      config: { permission: "REPAIR_INVOICES.CREATE" },
    },
    async (req, reply) => reply.status(201).send(await createRepairInvoice(req.body, actorOf(req), req.user.permissions, readRequestKey(req.headers))),
  )

  app.patch(
    "/:id",
    {
      schema: {
        params: repairInvoiceIdParams,
        body: updateRepairInvoiceBody,
        response: { 200: repairInvoice },
        description:
          "Drafts only (409 `REPAIR_INVOICE_STATUS`; a confirmed one is undone first). Sending `prices` or `serviceCharge` prices every line again (current cost " +
          "and VAT rate); a part whose price isn't sent keeps its own. Changing a price or the charge needs " +
          "`REPAIR_INVOICES.CHANGE_PRICES` (403); sending the ones it has isn't a change.",
      },
      config: { permission: "REPAIR_INVOICES.EDIT" },
    },
    (req) => updateRepairInvoice(req.params.id, req.body, actorOf(req), req.user.permissions),
  )

  app.post(
    "/:id/confirm-payment",
    {
      schema: {
        params: repairInvoiceIdParams,
        response: { 200: repairInvoice },
        description:
          "A draft paid with a method other than Credit becomes paymentConfirmed (409 `REPAIR_INVOICE_STATUS`, " +
          "`CONFIRMATION_MISMATCH`). Written to the job's history.",
      },
      config: { permission: "REPAIR_INVOICES.CONFIRM_PAYMENT" },
    },
    (req) => confirmRepairInvoice(req.params.id, "payment", actorOf(req)),
  )

  app.post(
    "/:id/confirm-credit",
    {
      schema: {
        params: repairInvoiceIdParams,
        response: { 200: repairInvoice },
        description:
          "A draft whose payment method is Credit becomes creditConfirmed (409 `REPAIR_INVOICE_STATUS`, " +
          "`CONFIRMATION_MISMATCH`). Written to the job's history.",
      },
      config: { permission: "REPAIR_INVOICES.CONFIRM_CREDIT" },
    },
    (req) => confirmRepairInvoice(req.params.id, "credit", actorOf(req)),
  )

  app.post(
    "/:id/undo-confirmation",
    {
      schema: {
        params: repairInvoiceIdParams,
        response: { 200: repairInvoice },
        description: "A payment or credit confirmed invoice back to draft (409 `REPAIR_INVOICE_STATUS`). Written to the job's history.",
      },
      config: { permission: "REPAIR_INVOICES.UNDO_CONFIRMATION" },
    },
    (req) => undoRepairInvoiceConfirmation(req.params.id, actorOf(req)),
  )

  app.post(
    "/:id/finalize",
    {
      schema: {
        params: repairInvoiceIdParams,
        response: { 200: repairInvoice },
        description:
          "Payment or credit confirmed only (409 `REPAIR_INVOICE_STATUS`). Gives the invoice number and starts each part's warranty; the repair " +
          "and its repair received note become issued. Moves no stock (the parts left it when the repair was completed).",
      },
      config: { permission: "REPAIR_INVOICES.FINALIZE" },
    },
    (req) => finalizeRepairInvoice(req.params.id, actorOf(req)),
  )

  app.post(
    "/:id/cancel",
    {
      schema: {
        params: repairInvoiceIdParams,
        body: cancelRepairInvoiceBody,
        response: { 200: repairInvoice },
        description:
          "With a reason, kept in the job's history (409 `REPAIR_INVOICE_STATUS` when already cancelled). A draft or a " +
          "confirmed one becomes cancelled; a finalized one cancelledAfterFinalized, and its repair goes back to completed and its note to " +
          "repairCompleted, so the repair can be invoiced again, reopened or its job cancelled. Moves no stock.",
      },
      config: { permission: "REPAIR_INVOICES.CANCEL" },
    },
    (req) => cancelRepairInvoice(req.params.id, req.body.reason, actorOf(req)),
  )
}

export default routes
