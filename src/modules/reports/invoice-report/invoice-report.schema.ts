import { z } from "zod"
import { money } from "#http/fields.js"
import { paymentMethod } from "#modules/sales/invoices/invoices.schema.js"

// The limits that keep the report fast: the longest period and the most invoices it answers.
export const MAX_DAYS = 366
export const MAX_ROWS = 20_000

// Sales invoices, repair (service) invoices and warranty invoices all live in the Invoice table.
export const invoiceType = z.enum(["sales", "service", "warranty"])

export const invoiceReportQuery = z.object({
  from: z.iso.date().describe("The first day, in the company's timezone (2026-12-01)"),
  to: z.iso.date().describe("The last day, included (2026-12-31); at most a year after from"),
  branch: z.coerce
    .number()
    .int()
    .positive()
    .max(2147483647)
    .optional()
    .describe("Only the invoices of this branch (its id, from GET /branches); every branch when left out"),
  type: invoiceType.optional().describe("Only this kind of invoice; every kind when left out"),
})

// What the screen shows: a few columns. The Excel (GET /invoice-report/excel) holds every detail.
const invoiceReportRow = z.object({
  id: z.number().int(),
  invoiceNumber: z.string(),
  type: invoiceType,
  finalizedAt: z.date(),
  customerName: z.string(),
  salesManagerName: z.string(),
  branchId: z.number().int(),
  branchName: z.string(),
  paymentMethod: paymentMethod.nullable(),
  grandTotal: money,
})

export const invoiceReport = z.object({
  rows: z.array(invoiceReportRow),
  totals: z.object({
    invoices: z.number().int(),
    subtotal: money,
    discount: money,
    vat: money,
    total: money,
  }),
  cancelled: z
    .object({ invoices: z.number().int(), total: money })
    .describe("Invoices finalized in the period and cancelled since: not in rows or totals"),
})

export type InvoiceReportQuery = z.infer<typeof invoiceReportQuery>
