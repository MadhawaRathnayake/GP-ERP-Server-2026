import { z } from "zod"
import { money } from "#http/fields.js"
import { invoiceStatus, paymentMethod } from "#modules/sales/invoices/invoices.schema.js"

export const MAX_DAYS = 366
export const MAX_ROWS = 20_000

export const invoiceType = z.enum(["sales", "service", "warranty"])

export const reportStatus = z.enum([...invoiceStatus.options, "all"])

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
  customer: z.string().min(1).optional().describe("Only this customer's invoices (its id)"),
  salesManager: z.string().min(1).optional().describe("Only the invoices of this sales person (a user id)"),
  paymentMethod: paymentMethod.optional().describe("Only invoices paid this way"),
  status: reportStatus
    .optional()
    .describe("Only invoices in this status (all: every status); finalized when left out. Dated by finalizedAt, or createdAt if never finalized"),
  minAmount: z
    .string()
    .regex(/^\d{1,12}(\.\d{1,2})?$/, "Enter an amount like 10000 or 10000.50")
    .optional()
    .describe("Only where the invoice's total is at least this (stored amount, compared by the database)"),
  maxAmount: z
    .string()
    .regex(/^\d{1,12}(\.\d{1,2})?$/, "Enter an amount like 10000 or 10000.50")
    .optional()
    .describe("Only where the invoice's total is at most this"),
})

const invoiceReportRow = z.object({
  id: z.number().int(),
  invoiceNumber: z.string(),
  type: invoiceType,
  status: invoiceStatus,
  date: z.date().describe("The date the report goes by: finalizedAt, or createdAt for an invoice never finalized"),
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
    .nullable()
    .describe("Invoices finalized in the period and cancelled since: not in rows or totals. Only for status finalized, else null"),
})

export type InvoiceReportQuery = z.infer<typeof invoiceReportQuery>
