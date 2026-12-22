import { z } from "zod"
import { money } from "#http/fields.js"
import { paymentMethod } from "#modules/sales/invoices/invoices.schema.js"

export const MAX_DAYS = 366
export const MAX_LINES = 50_000

export const invoiceType = z.enum(["sales", "service", "warranty"])

export const itemReportQuery = z.object({
  from: z.iso.date().describe("The first day, in the company's timezone (2026-12-01)"),
  to: z.iso.date().describe("The last day, included (2026-12-31); at most a year after from"),
  branch: z.coerce
    .number()
    .int()
    .positive()
    .max(2147483647)
    .optional()
    .describe("Only the lines of this branch's invoices (its id, from GET /branches); every branch when left out"),
  type: invoiceType.optional().describe("Only this kind of invoice; every kind when left out"),
  customer: z.string().min(1).optional().describe("Only this customer's invoices (its id)"),
  salesManager: z.string().min(1).optional().describe("Only the invoices of this sales person (a user id)"),
  paymentMethod: paymentMethod.optional().describe("Only invoices paid this way"),
  product: z.string().min(1).optional().describe("Only the lines of this product (its id)"),
  category: z.string().min(1).optional().describe("Only the lines of products in this category (its id)"),
  minAmount: z
    .string()
    .regex(/^\d{1,12}(\.\d{1,2})?$/, "Enter an amount like 10000 or 10000.50")
    .optional()
    .describe("Only where the line's total is at least this (stored amount, compared by the database)"),
  maxAmount: z
    .string()
    .regex(/^\d{1,12}(\.\d{1,2})?$/, "Enter an amount like 10000 or 10000.50")
    .optional()
    .describe("Only where the line's total is at most this"),
})

const itemReportRow = z.object({
  id: z.number().int(),
  invoiceId: z.number().int(),
  invoiceNumber: z.string(),
  type: invoiceType,
  finalizedAt: z.date(),
  customerName: z.string(),
  sku: z.string(),
  productName: z.string(),
  quantity: z.number().int(),
  unitPrice: money,
  lineTotal: money,
})

export const itemReport = z.object({
  rows: z.array(itemReportRow),
  totals: z.object({
    lines: z.number().int(),
    quantity: z.number().int(),
    subtotal: money,
    discount: money,
    vat: money,
    total: money,
  }),
})

export type ItemReportQuery = z.infer<typeof itemReportQuery>
