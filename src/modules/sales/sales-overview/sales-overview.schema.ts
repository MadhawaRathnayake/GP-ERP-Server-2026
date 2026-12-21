import { z } from "zod"
import { dateOnly, money } from "#http/fields.js"
import { pageQuery, pageResult } from "#http/pagination.js"
import { quotationStatus, invoiceType } from "#modules/sales/quotations/quotations.schema.js"
import { invoiceStatus, paymentMethod } from "#modules/sales/invoices/invoices.schema.js"
import { deliveryNoteStatus } from "#modules/sales/delivery-notes/delivery-notes.schema.js"
import { SALES_STAGES, SALES_STEPS } from "./sales-overview.rules.lifecycle.js"

// Integer ids: anything above 2^31 − 1 can't exist (and would fail in Prisma, not 404).
const intId = z.coerce.number().int().positive().max(2147483647)

export const salesOrderIdParams = z.object({ id: intId })

export const listSalesOrdersQuery = pageQuery.extend({
  q: z
    .string()
    .max(200)
    .optional()
    .describe(
      "Any part of the order, quotation, invoice (also draft and cancelled ones) or delivery note number, the customer's " +
        "name or code, the sales manager's name, or the cheque or bank details. A day (2026-11-19, 19/11/2026, 19 Nov " +
        "2026) or a month (2026-11, Nov 2026) also finds the orders with a document on it; an amount (245000, 245,000.00) " +
        "the orders with that quotation or invoice total",
    ),
  sort: z
    .enum(["order", "quotation", "invoice", "deliveryNote"])
    .default("order")
    .describe(
      "Newest first by: order = the order's first document (default); quotation = quotation date; invoice = invoice " +
        "date (a draft's creation date); deliveryNote = issue date (a draft's creation date). Orders without that document come last",
    ),
  show: z
    .enum(["all", "invoiced", "delivery"])
    .default("all")
    .describe("invoiced = orders with a finalized invoice; delivery = orders with a delivery note that isn't cancelled"),
  branch: intId.optional().describe("Only the orders of this branch (its id, from GET /branches); every branch when left out"),
})

const party = z.object({ id: z.string(), name: z.string() })

const salesStep = z.object({
  key: z.enum(SALES_STEPS),
  state: z.enum(["done", "current", "stopped", "pending"]).describe("stopped = the order was cancelled at this step"),
  at: z.date().nullable().describe("When it was reached, where a document records it"),
  by: z.string().nullable().describe("Who did it, where a document records it"),
})

const quotationRef = z.object({
  id: z.number().int(),
  quotationNumber: z.string(),
  quotationDate: dateOnly,
  status: quotationStatus,
  grandTotal: money,
})

const invoiceRef = z.object({
  id: z.number().int(),
  number: z.string().describe("The invoice number, or the draft number while it is a draft"),
  status: invoiceStatus,
  createdAt: z.date(),
  finalizedAt: z.date().nullable(),
  grandTotal: money,
  paymentMethod: paymentMethod.nullable(),
})

const deliveryNoteRef = z.object({
  id: z.number().int(),
  deliveryNoteNumber: z.string(),
  status: deliveryNoteStatus,
  issuedAt: z.date().nullable(),
})

// A list row.
export const salesOrderSummary = z.object({
  id: z.number().int(),
  orderNumber: z.string().describe("GPSO-0000001"),
  createdAt: z.date().describe("When its first document was made"),
  branchId: z.number().int().describe("Its first document's branch (the quotation's, or the direct invoice's); GET /branches has its name"),
  type: invoiceType,
  customer: party.extend({ code: z.string() }),
  quotation: quotationRef.nullable().describe("null for a direct invoice"),
  invoice: invoiceRef.nullable().describe("The current invoice: the one that isn't cancelled, else the latest cancelled one"),
  deliveryNote: deliveryNoteRef.nullable().describe("The current invoice's, unless it was cancelled with the invoice"),
  amount: z.object({
    value: money,
    source: z.enum(["invoice", "quotation"]).describe("The live invoice's total, else the quotation's"),
  }),
  stage: z.enum(SALES_STAGES).describe("Where the order is; see sales-overview.rules.lifecycle.ts"),
  steps: z.array(salesStep).describe("The steps this order goes through, in order"),
})

export const salesOrderPage = pageResult(salesOrderSummary)

const line = z.object({
  lineNo: z.number().int(),
  productId: z.string(),
  sku: z.string(),
  description: z.string(),
  quantity: z.number().int(),
  unitPrice: money,
  discountAmount: money,
  taxAmount: money,
  lineTotal: money,
})

const invoiceDetail = invoiceRef.extend({
  draftNumber: z.string(),
  invoiceNumber: z.string().nullable(),
  isImported: z.boolean(),
  dueDate: dateOnly,
  paymentDetails: z.string().nullable(),
  creator: party.nullable(),
  finalizer: party.nullable(),
  cancelledAt: z.date().nullable(),
  canceller: party.nullable(),
})

// One order with everything its documents say.
export const salesOrder = salesOrderSummary.extend({
  salesManager: party,
  deliveryLocation: z.string().nullable(),
  quotation: quotationRef
    .extend({
      validUntil: dateOnly.nullable(),
      creator: party.nullable(),
      confirmedBy: party.nullable().describe("Who confirmed the payment or credit"),
    })
    .nullable(),
  invoices: z.array(invoiceDetail).describe("Every invoice of the order, newest first; the cancelled ones are its history"),
  deliveryNote: deliveryNoteRef
    .extend({
      createdAt: z.date(),
      itemVerifier: z.string().nullable(),
      itemIssuer: z.string().nullable(),
      deliveredAt: z.date().nullable(),
      deliveredBy: z.string().nullable(),
    })
    .nullable(),
  lines: z.array(line).describe("The products: the current invoice's lines, else the quotation's"),
  linesFrom: z.enum(["invoice", "quotation"]),
  totals: z.object({
    serviceCharge: money.nullable().describe("Imported old service and warranty orders: the invoice's charge"),
    subtotal: money,
    discountTotal: money,
    taxTotal: money,
    grandTotal: money,
  }),
})

export type ListSalesOrdersQuery = z.infer<typeof listSalesOrdersQuery>
