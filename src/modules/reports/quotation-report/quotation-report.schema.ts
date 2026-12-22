import { z } from "zod"
import { money } from "#http/fields.js"
import { quotationStatus } from "#modules/sales/quotations/quotations.schema.js"

export const MAX_DAYS = 366
export const MAX_ROWS = 20_000

export const quotationReportQuery = z.object({
  from: z.iso.date().describe("The first quotation date (2026-12-01)"),
  to: z.iso.date().describe("The last quotation date, included (2026-12-31); at most a year after from"),
  branch: z.coerce
    .number()
    .int()
    .positive()
    .max(2147483647)
    .optional()
    .describe("Only the quotations of this branch (its id, from GET /branches); every branch when left out"),
  status: quotationStatus.optional().describe("Only quotations in this status; every status when left out"),
  customer: z.string().min(1).optional().describe("Only this customer's quotations (its id)"),
  salesManager: z.string().min(1).optional().describe("Only the quotations of this sales person (a user id)"),
  minAmount: z
    .string()
    .regex(/^\d{1,12}(\.\d{1,2})?$/, "Enter an amount like 10000 or 10000.50")
    .optional()
    .describe("Only where the quotation's total is at least this (stored amount, compared by the database)"),
  maxAmount: z
    .string()
    .regex(/^\d{1,12}(\.\d{1,2})?$/, "Enter an amount like 10000 or 10000.50")
    .optional()
    .describe("Only where the quotation's total is at most this"),
})

const quotationReportRow = z.object({
  id: z.number().int(),
  quotationNumber: z.string(),
  quotationDate: z.date(),
  validUntil: z.date().nullable(),
  status: quotationStatus,
  customerName: z.string(),
  salesManagerName: z.string(),
  branchId: z.number().int(),
  branchName: z.string(),
  grandTotal: money,
})

export const quotationReport = z.object({
  rows: z.array(quotationReportRow),
  totals: z.object({
    quotations: z.number().int(),
    subtotal: money,
    discount: money,
    vat: money,
    total: money,
  }),
  statuses: z.array(z.object({ status: quotationStatus, quotations: z.number().int() })).describe("How many of the rows are in each status"),
})

export type QuotationReportQuery = z.infer<typeof quotationReportQuery>
