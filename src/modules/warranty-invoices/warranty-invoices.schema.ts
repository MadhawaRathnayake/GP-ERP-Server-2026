import { z } from "zod"
import { money } from "#http/fields.js"
import { pageQuery, pageResult } from "#http/pagination.js"
import { documentCustomer, invoiceItem, invoiceSerialPick, invoiceStatus, paymentMethod } from "#modules/invoices/invoices.schema.js"
import { paymentProblems } from "#modules/invoices/invoices.rules.js"
import { dateOnly, documentListLimit, onlySearchesAbove100, searchText } from "#modules/quotations/quotations.schema.js"
import { troubleshootStatus } from "#modules/troubleshoots/troubleshoots.schema.js"

const customerId = z.string().regex(/^CUST\d{6,}$/, "Must be a customer id like CUST000001")
const productId = z.string().regex(/^PROD\d{6,}$/, "Must be a product id like PROD000001")
// Integer ids: anything above 2^31 − 1 can't exist (and would fail in Prisma, not 404).
const intId = z.coerce.number().int().positive().max(2147483647)
const text = (max: number) => z.string().trim().min(1).max(max)

// Money as the database stores it (Decimal(14, 2)): more decimals would be rounded on save, changing the amount typed.
const fee = money.refine((value) => value.gt(0), "Must be more than 0").refine((value) => value.decimalPlaces() <= 2, "At most 2 decimals")

export const warrantyInvoiceIdParams = z.object({ id: intId })

const person = z.object({ id: z.string(), name: z.string() })

// What a list row shows of the claim.
const claimSummary = z.object({
  id: z.number().int(),
  troubleshootNumber: z.string(),
  status: troubleshootStatus,
  isNonGp: z.boolean(),
  customerName: z.string().nullable().describe("Non-GP claim: the customer typed on it"),
  serialNumber: z.string().nullable().describe("The faulty unit's serial"),
  model: z.string().describe("The faulty unit's model"),
})

// A list row.
export const warrantyInvoiceSummary = z.object({
  id: z.number().int(),
  draftNumber: z.string().describe("IN26DEC01000003-draft, given on create"),
  invoiceNumber: z.string().nullable().describe("IN26DEC01000014, given on finalize; show it, else draftNumber"),
  status: invoiceStatus,
  customerId: z.string(),
  customer: person.extend({ code: z.string() }),
  warrantyClaimId: z.number().int(),
  warrantyClaim: claimSummary,
  paymentMethod: paymentMethod.nullable(),
  paymentDetails: z.string().nullable(),
  dueDate: dateOnly,
  serviceCharge: money.nullable().describe("The claim's fee, without VAT; null: no fee (the invoice is 0.00)"),
  serviceTaxRate: money.nullable().describe("VAT percent on the fee: the settings' rate, or 0 when no VAT is added; null without a fee"),
  subtotal: money,
  discountTotal: money.describe("Always 0"),
  taxTotal: money,
  grandTotal: money.describe("0.00 for a free claim"),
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

export const warrantyInvoice = warrantyInvoiceSummary.extend({
  customer: documentCustomer,
  items: z.array(invoiceItem).describe("The replacement products, each at 0.00 with the warranty it gets"),
  serialPicks: z.array(invoiceSerialPick).describe("The replacement units scanned (picked on the draft, sold once finalized)"),
  oldInvoiceId: z.number().int().nullable().describe("GP claim: the invoice the faulty unit was sold on"),
  oldInvoiceNumber: z.string().nullable(),
  oldSerialItemId: z.number().int().nullable().describe("The faulty unit, when the system knows it"),
  oldSerialNumber: z.string().nullable(),
  productModel: z.string().nullable().describe("The faulty unit's model"),
  warrantyClaim: claimSummary.extend({
    faultyUnitReceived: z.boolean(),
    letterReceived: z.boolean(),
    faultyWarrantyEndsAt: dateOnly.nullable().describe("When the faulty unit's warranty ends (the rest choice); null when unknown"),
    oldInvoiceFinalizedAt: z.date().nullable().describe("When the faulty unit was sold (its invoice's date)"),
  }),
  deliveryNote: z.object({ id: z.number().int(), deliveryNoteNumber: z.string(), status: z.string() }).nullable(),
  confirmer: person.nullable(),
  finalizer: person.nullable(),
  canceller: person.nullable(),
})

export const warrantyInvoicePage = pageResult(warrantyInvoiceSummary)

export const warrantyInvoiceSummaryList = z.array(warrantyInvoiceSummary)

export const warrantyInvoiceIdsQuery = z.object({
  ids: z
    .string()
    .regex(/^[1-9]\d*(,[1-9]\d*)*$/, "Comma-separated invoice ids")
    .transform((list) => [...new Set(list.split(",").map(Number))])
    .pipe(z.array(z.number().int().max(2147483647)).max(100))
    .describe("Comma-separated invoice ids, at most 100 (ids of other invoices are left out)"),
})

export const listWarrantyInvoicesQuery = pageQuery
  .extend({
    limit: documentListLimit,
    q: searchText
      .optional()
      .describe("Every word (3+ characters) must match part of the invoice or draft number, the troubleshoot number, the faulty serial, or the customer's code or name"),
    since: dateOnly.optional().describe("Created on or after this day (UTC), plus every older one not finalized: a list's usual window"),
    status: invoiceStatus.optional(),
  })
  .refine(...onlySearchesAbove100)

/** The warranty a replacement line gets (D24). */
export const lineWarrantyInput = z.object({
  choice: z.enum(["rest", "full", "other", "none"]).describe("rest of the faulty unit's warranty, a new full one (the product's), other months, or none"),
  months: z.number().int().min(1).max(600).optional().describe("other only"),
  reason: text(500).nullable().optional().describe("Required for other and none"),
})

export const replacementLineInput = z.object({
  productId: productId.describe("The replacement product"),
  quantity: z.number().int().min(1).max(100),
  warranty: lineWarrantyInput,
})

const warrantyInvoiceFields = z.object({
  customerId: customerId.describe("Who gets the replacement. GP claim: the claim's customer (left out = it); non-GP claim: required"),
  paymentMethod: paymentMethod.nullable().describe("How the fee is paid; needed to confirm payment or credit"),
  paymentDetails: text(200).nullable().describe("Cheque number and bank, or the bank of a transfer"),
  dueDate: dateOnly.describe("Today when left out on create"),
  notes: text(2000).nullable().describe("Internal, not printed"),
  fee: fee.nullable().describe("Without VAT; null: no fee. Left out on create: the claim's fee"),
  addVat: z.boolean().describe("VAT at the settings' rate on the fee (default true); false: no VAT, e.g. a delivery charge"),
  lines: z
    .array(replacementLineInput)
    .min(1)
    .max(20)
    .describe("The replacement products, each at 0.00 with its warranty. Sending them replaces every line"),
  faultyUnitReceived: z.boolean().describe("The faulty unit was taken back"),
  letterReceived: z.boolean().describe("The customer's signed acceptance letter was received"),
})

export const createWarrantyInvoiceBody = warrantyInvoiceFields
  .extend({
    troubleshootId: intId.describe("An emailed troubleshoot without an invoice that isn't cancelled"),
    customerId: warrantyInvoiceFields.shape.customerId.optional(),
    paymentMethod: warrantyInvoiceFields.shape.paymentMethod.default(null),
    paymentDetails: warrantyInvoiceFields.shape.paymentDetails.default(null),
    dueDate: warrantyInvoiceFields.shape.dueDate.optional(),
    notes: warrantyInvoiceFields.shape.notes.default(null),
    fee: warrantyInvoiceFields.shape.fee.optional(),
    addVat: warrantyInvoiceFields.shape.addVat.default(true),
    faultyUnitReceived: warrantyInvoiceFields.shape.faultyUnitReceived.default(false),
    letterReceived: warrantyInvoiceFields.shape.letterReceived.default(false),
  })
  .superRefine((body, ctx) => {
    for (const [field, message] of Object.entries(paymentProblems("warranty", body.paymentMethod, body.paymentDetails))) {
      ctx.addIssue({ code: "custom", path: [field], message })
    }
  })

// Drafts only. From the fields without defaults (see the pitfall in AGENTS.md).
export const updateWarrantyInvoiceBody = warrantyInvoiceFields.partial()

export const cancelWarrantyInvoiceBody = z.object({
  reason: text(500).describe("Why it is cancelled (a finalized one: why the issue is reversed)"),
})

export type ListWarrantyInvoicesQuery = z.infer<typeof listWarrantyInvoicesQuery>
export type CreateWarrantyInvoiceBody = z.infer<typeof createWarrantyInvoiceBody>
export type UpdateWarrantyInvoiceBody = z.infer<typeof updateWarrantyInvoiceBody>
export type ReplacementLineInput = z.infer<typeof replacementLineInput>
