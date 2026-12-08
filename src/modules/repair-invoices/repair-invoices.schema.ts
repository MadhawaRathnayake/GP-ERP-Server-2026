import { z } from "zod"
import { money } from "#http/fields.js"
import { pageQuery, pageResult } from "#http/pagination.js"
import { documentCustomer, invoiceItem, invoiceStatus, paymentMethod } from "#modules/invoices/invoices.schema.js"
import { paymentProblems } from "#modules/invoices/invoices.rules.js"
import { dateOnly, documentListLimit, onlySearchesAbove100, searchText } from "#modules/quotations/quotations.schema.js"
import { repairReceivedNoteStatus } from "#modules/repair-received-notes/repair-received-notes.schema.js"
import { repairStatus } from "#modules/repairs/repairs.schema.js"

const customerId = z.string().regex(/^CUST\d{6,}$/, "Must be a customer id like CUST000001")
const productId = z.string().regex(/^PROD\d{6,}$/, "Must be a product id like PROD000001")
// Integer ids: anything above 2^31 − 1 can't exist (and would fail in Prisma, not 404).
const intId = z.coerce.number().int().positive().max(2147483647)
const text = (max: number) => z.string().trim().min(1).max(max)

// Money as the database stores it (Decimal(14, 2)): more decimals would be rounded on save, changing the amount typed.
const amount = money.refine((value) => value.gte(0), "Must be 0 or more").refine((value) => value.decimalPlaces() <= 2, "At most 2 decimals")

export const repairInvoiceIdParams = z.object({ id: intId })

const person = z.object({ id: z.string(), name: z.string() })

// What a list row shows of the repair and its repair received note.
const repairSummary = z.object({
  id: z.number().int(),
  repairNumber: z.string(),
  status: repairStatus,
  repairReceivedNote: z.object({
    id: z.number().int(),
    repairReceivedNoteNumber: z.string(),
    status: repairReceivedNoteStatus,
    isNonGp: z.boolean(),
    customerName: z.string().nullable().describe("Non-GP item: the customer typed on the note"),
    items: z.array(z.object({ model: z.string(), serialNumber: z.string().nullable() })),
  }),
})

// A list row.
export const repairInvoiceSummary = z.object({
  id: z.number().int(),
  draftNumber: z.string().describe("IN26DEC01000003-draft, given on create"),
  invoiceNumber: z.string().nullable().describe("IN26DEC01000014, given on finalize; show it, else draftNumber"),
  status: invoiceStatus,
  customerId: z.string(),
  customer: person.extend({ code: z.string() }),
  repairId: z.number().int(),
  repair: repairSummary,
  paymentMethod: paymentMethod.nullable(),
  paymentDetails: z.string().nullable(),
  dueDate: dateOnly,
  serviceCharge: money.nullable().describe("Without VAT; always set on a repair invoice"),
  serviceTaxRate: money.nullable().describe("VAT percent on the service charge, from the settings when it was saved"),
  subtotal: money.describe("The parts' line subtotals plus the service charge, without VAT"),
  discountTotal: money.describe("Always 0: repairs have no discounts"),
  taxTotal: money,
  grandTotal: money,
  notes: z.string().nullable(),
  confirmedBy: z.string().nullable().describe("Who confirmed its payment or credit; kept when cancelled, cleared when undone"),
  confirmedAt: z.date().nullable(),
  finalizedBy: z.string().nullable(),
  finalizedAt: z.date().nullable().describe("The invoice date printed on a finalized invoice"),
  cancelledBy: z.string().nullable(),
  cancelledAt: z.date().nullable(),
  branchId: z.number().int().describe("The branch of the user who made it; GET /branches has its name"),
  createdBy: z.string().nullable(),
  creator: person.nullable(),
  createdAt: z.date(),
  modifiedBy: z.string().nullable(),
  modifiedAt: z.date().nullable(),
  isDeleted: z.boolean(),
})

export const repairInvoice = repairInvoiceSummary.extend({
  customer: documentCustomer,
  items: z.array(invoiceItem).describe("One line per spare part of the repair, in its order"),
  repair: repairSummary.extend({
    reportDate: dateOnly,
    technician: person,
    errorDescription: z.string().nullable(),
    repairTypes: z.array(z.string()),
    completedAt: z.date().nullable(),
    repairReceivedNote: repairSummary.shape.repairReceivedNote.extend({
      receivedAt: z.date(),
      customerPhone: z.string().nullable().describe("Non-GP item"),
      requesterName: z.string().nullable().describe("GP item brought in by someone who isn't the customer"),
    }),
    units: z.array(z.object({ productId: z.string(), serialNumber: z.string() })).describe("The serial units of its parts"),
  }),
  confirmer: person.nullable(),
  finalizer: person.nullable(),
  canceller: person.nullable(),
})

export const repairInvoicePage = pageResult(repairInvoiceSummary)

export const repairInvoiceSummaryList = z.array(repairInvoiceSummary)

export const repairInvoiceIdsQuery = z.object({
  ids: z
    .string()
    .regex(/^[1-9]\d*(,[1-9]\d*)*$/, "Comma-separated invoice ids")
    .transform((list) => [...new Set(list.split(",").map(Number))])
    .pipe(z.array(z.number().int().max(2147483647)).max(100))
    .describe("Comma-separated invoice ids, at most 100 (ids of other invoices are left out)"),
})

export const listRepairInvoicesQuery = pageQuery
  .extend({
    limit: documentListLimit,
    q: searchText
      .optional()
      .describe("Every word (3+ characters) must match part of the invoice or draft number, the repair or note number, or the customer's code or name"),
    since: dateOnly.optional().describe("Created on or after this day (UTC), plus every older draft: a list's usual window"),
    status: invoiceStatus.optional(),
  })
  .refine(...onlySearchesAbove100)

export const partPriceInput = z.object({
  productId: productId.describe("One of the repair's spare parts"),
  unitPrice: amount.describe("Without VAT"),
})

const repairInvoiceFields = z.object({
  customerId: customerId.describe("Who pays. Left out on create: the note's customer (a non-GP note has none: required)"),
  paymentMethod: paymentMethod.describe("How it was paid (it is invoiced once paid)"),
  paymentDetails: text(200).nullable().describe("Cheque number and bank, or the bank of a transfer"),
  dueDate: dateOnly.describe("Today when left out on create"),
  notes: text(2000).nullable().describe("Internal, not printed"),
  serviceCharge: amount.describe("Without VAT. Left out on create: the repair's"),
  prices: z
    .array(partPriceInput)
    .max(100)
    .refine((prices) => new Set(prices.map((price) => price.productId)).size === prices.length, "Each product once")
    .describe("Prices of the repair's spare parts to set. A part left out keeps its price (on create: its product's)"),
})

export const createRepairInvoiceBody = repairInvoiceFields
  .extend({
    repairId: intId.describe("A completed repair without an invoice that isn't cancelled"),
    customerId: repairInvoiceFields.shape.customerId.optional(),
    paymentDetails: repairInvoiceFields.shape.paymentDetails.default(null),
    dueDate: repairInvoiceFields.shape.dueDate.optional(),
    notes: repairInvoiceFields.shape.notes.default(null),
    serviceCharge: repairInvoiceFields.shape.serviceCharge.optional(),
    prices: repairInvoiceFields.shape.prices.default([]),
  })
  .superRefine((body, ctx) => {
    for (const [field, message] of Object.entries(paymentProblems("service", body.paymentMethod, body.paymentDetails))) {
      ctx.addIssue({ code: "custom", path: [field], message })
    }
  })

// Drafts only. From the fields without defaults (see the pitfall in AGENTS.md).
export const updateRepairInvoiceBody = repairInvoiceFields.partial()

export const cancelRepairInvoiceBody = z.object({ reason: text(500).describe("Why it is cancelled") })

export type ListRepairInvoicesQuery = z.infer<typeof listRepairInvoicesQuery>
export type CreateRepairInvoiceBody = z.infer<typeof createRepairInvoiceBody>
export type UpdateRepairInvoiceBody = z.infer<typeof updateRepairInvoiceBody>
