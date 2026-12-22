import { z } from "zod"
import { invoiceType } from "#modules/reports/invoice-report/invoice-report.schema.js"

export const salesSummaryQuery = z.object({
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Choose a month like 2026-12")
    .optional()
    .describe("The month to sum up (2026-12), with the 5 before it; the current month in the company's timezone when left out"),
  types: z
    .string()
    .default("sales")
    .pipe(z.string().transform((list) => [...new Set(list.split(","))]).pipe(z.array(invoiceType).min(1)))
    .describe("Kinds of invoice, comma separated (sales,service,warranty); sales when left out"),
  branchId: z.coerce
    .number()
    .int()
    .positive()
    .max(2147483647)
    .optional()
    .describe("Only this branch's invoices; every branch when left out"),
  salesPersonId: z.string().min(1).optional().describe("Only invoices of customers this sales person looks after (Customer.salesPersonId)"),
})

const amount = z.string().meta({ example: "1250000.50" })
const percent = z.string().nullable().meta({ example: "12.5" })

export const salesSummary = z.object({
  month: z.string(),
  months: z.array(
    z.object({
      month: z.string(),
      invoiceCount: z.number().int(),
      cancelledCount: z.number().int(),
      salesNet: amount,
      cancelledNet: amount,
      net: amount,
      vat: amount,
      totalWithVat: amount,
      changePercent: percent,
      days: z.array(z.object({ date: z.string(), net: amount })),
    }),
  ),
  totals: z.object({
    net: amount,
    vat: amount,
    totalWithVat: amount,
    invoiceCount: z.number().int(),
    cancelledCount: z.number().int(),
    cancelledNet: amount,
    growthPercent: percent,
    averagePerDay: amount,
    highestDay: z.object({ date: z.string(), net: amount }).nullable(),
    daysWithSales: z.number().int(),
  }),
  days: z.array(z.object({ date: z.string(), net: amount })),
  categories: z.array(z.object({ name: z.string(), net: amount, percentOfMonth: percent })),
  customers: z.array(z.object({ id: z.string(), name: z.string(), salesPerson: z.string().nullable(), net: amount, invoiceCount: z.number().int() })),
})

export type SalesSummaryQuery = z.infer<typeof salesSummaryQuery>
