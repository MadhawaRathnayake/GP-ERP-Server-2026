import { z } from "zod"
import { money } from "#http/fields.js"
import { pageQuery, pageResult } from "#http/pagination.js"
import { contentProblems, fieldsNotAllowed, FIELDS_OF_TYPE } from "./quotations.types.js"

const customerId = z.string().regex(/^CUST\d{6,}$/, "Must be a customer id like CUST000001")
const productId = z.string().regex(/^PROD\d{6,}$/, "Must be a product id like PROD000001")
const userId = z.string().regex(/^USER\d{5,}$/, "Must be a user id like USER00001")

// The id column is a Postgres integer, so anything above 2^31 − 1 can't exist (and would fail in Prisma, not 404).
export const quotationIdParams = z.object({ id: z.coerce.number().int().positive().max(2147483647) })

/** A @db.Date column: "2026-11-04" in requests and responses, a Date at UTC midnight in code. Also used by invoices. */
export const dateOnly = z
  .codec(z.iso.date(), z.date(), {
    decode: (day) => new Date(`${day}T00:00:00.000Z`),
    encode: (date) => date.toISOString().slice(0, 10),
  })
  .meta({ type: "string", format: "date", example: "2026-11-04" })

// The six document lists' search (`q`, Advanced search): every word of at least 3 characters must match, in any order
// ("26JUL perera"). Shorter words are left out: they would match nearly everything and can't use the indexes.
export const searchWords = (q: string | undefined) => (q ?? "").split(/\s+/).filter((word) => word.length >= 3)
export const searchText = z
  .string()
  .trim()
  .refine((q) => searchWords(q).length > 0, "Type a word of at least 3 characters to search")

// A document list's page: up to 100 rows, or up to 1,000 for a search (Advanced search lets the user choose).
export const documentListLimit = z.coerce.number().int().min(1).max(1000).default(20)
export const onlySearchesAbove100: [(query: { q?: string; limit: number }) => boolean, { message: string; path: string[] }] = [
  (query) => query.limit <= 100 || query.q !== undefined,
  { message: "Only a search (q) may ask for more than 100 rows", path: ["limit"] },
]

export const quotationStatus = z
  .enum([
    "active",
    "cancelled",
    "cancelledAfterCredit",
    "cancelledAfterPayment",
    "creditConfirmed",
    "paymentConfirmed",
    "invoiceCreated",
    "autoCancelled",
  ])
  .describe(
    "New quotations are active. Cancelling a credit- or payment-confirmed quotation stores cancelledAfterCredit or " +
      "cancelledAfterPayment. invoiceCreated is set by the invoice feature and locks the quotation. autoCancelled is set " +
      "by the server on an active quotation nobody has dated or changed in 3 months; it reopens like cancelled",
  )

export const quotationType = z
  .enum(["sales", "service", "warranty"])
  .describe(
    `Which reference fields the quotation has: service → ${FIELDS_OF_TYPE.service.join(", ")}; warranty → ` +
      `${FIELDS_OF_TYPE.warranty.join(", ")}; sales → none. The others must be null`,
  )

export const paymentTerms = z.enum(["cashOnDelivery", "advancePayment"]).describe("How the customer pays; null = not set")

// The statuses a user may set. The rest are set by the system (see schema.prisma).
const settableStatus = z.enum(["active", "cancelled", "creditConfirmed", "paymentConfirmed"])

export const discountType = z
  .enum(["none", "percentage", "fixed"])
  .describe("percentage = discountValue % of the line subtotal; fixed = discountValue off the whole line, not per unit")

const party = z.object({ id: z.string(), name: z.string() })

export const quotationItem = z.object({
  id: z.number().int(),
  lineNo: z.number().int(),
  productId: z.string(),
  product: z.object({ sku: z.string(), description: z.string().nullable(), imageUrl: z.string().nullable() }),
  description: z.string(),
  quantity: z.number().int(),
  unitPrice: money,
  unitCost: money.describe("Product cost when the line was saved"),
  discountType,
  discountValue: money,
  taxRate: money.describe("VAT percent from the settings when the line was saved"),
  subtotal: money,
  discountAmount: money,
  taxAmount: money,
  lineTotal: money,
})

// A list row: the quotation without its lines.
export const quotationSummary = z.object({
  id: z.number().int(),
  quotationNumber: z.string().describe("GPQ-0000001: set by the database, shown wherever the quotation is named"),
  customerId: z.string(),
  customer: party.extend({ code: z.string() }),
  salesManagerId: z.string(),
  salesManager: party,
  quotationDate: dateOnly,
  validUntil: dateOnly.nullable(),
  type: quotationType,
  repairReceiveNoteId: z.string().nullable(),
  troubleshootId: z.string().nullable(),
  oldInvoiceId: z.number().int().nullable().describe("Service and warranty: the invoice the item was sold on"),
  oldInvoiceNumber: z.string().nullable().describe("Its number; old-system text without a link on imported quotations"),
  oldSerialItemId: z.number().int().nullable().describe("Service and warranty: the unit it is about"),
  oldSerialNumber: z.string().nullable().describe("Its serial; old-system text without a link on imported quotations"),
  productModel: z.string().nullable(),
  paymentTerms: paymentTerms.nullable(),
  deliveryLocation: z.string().nullable(),
  serviceCharge: money.nullable().describe("Service quotations only: the price, instead of product lines"),
  serviceTaxRate: money.nullable().describe("Service quotations only: VAT percent from the settings when the charge was saved"),
  isPreOrdered: z.boolean(),
  status: quotationStatus,
  confirmedById: z.string().nullable().describe("Who set paymentConfirmed or creditConfirmed; kept when cancelled, cleared when reopened"),
  confirmedBy: party.nullable(),
  subtotal: money,
  discountTotal: money,
  taxTotal: money,
  grandTotal: money,
  notes: z.string().nullable(),
  terms: z.string().nullable(),
  branchId: z.number().int().describe("The branch of the user who made it; GET /branches has its name"),
  createdBy: z.string().nullable(),
  createdAt: z.date(),
  modifiedBy: z.string().nullable(),
  modifiedAt: z.date().nullable(),
  isDeleted: z.boolean(),
})

// The detail's customer has what the printed quotation shows ("Bill To").
const documentCustomer = party.extend({
  code: z.string(),
  email: z.string().nullable(),
  phones: z.array(z.string()),
  houseNumber: z.string().nullable(),
  street: z.string().nullable(),
  city: z.string().nullable(),
  district: z.string().nullable(),
  country: z.string(),
  contactPerson: z.string().nullable(),
  contactPhones: z.array(z.string()),
  vatNumber: z.string().nullable(),
})

export const quotation = quotationSummary.extend({ customer: documentCustomer, items: z.array(quotationItem) })

export const quotationPage = pageResult(quotationSummary)

export const listQuotationsQuery = pageQuery.extend({
  limit: documentListLimit,
  q: searchText
    .optional().describe("Every word (3+ characters) must match part of the quotation number or the customer's code or name"),
  since: dateOnly.optional().describe("Created on or after this day (UTC), plus every older one still open (active, or confirmed and not invoiced): a list's usual window"),
  customerId: customerId.optional(),
  salesManagerId: userId.optional(),
  status: quotationStatus.optional(),
  type: quotationType.optional(),
  from: dateOnly.optional().describe("Quotation date on or after this day"),
  to: dateOnly.optional().describe("Quotation date on or before this day"),
  includeDeleted: z.stringbool().default(false).describe("Include deleted quotations"),
}).refine(...onlySearchesAbove100)

export const quotationIdsQuery = z.object({
  ids: z
    .string()
    .regex(/^[1-9]\d*(,[1-9]\d*)*$/, "Comma-separated quotation ids")
    .transform((text) => [...new Set(text.split(",").map(Number))])
    .pipe(z.array(z.number().int().max(2147483647)).max(100))
    .describe("Comma-separated quotation ids, at most 100"),
})

export const quotationSummaryList = z.array(quotationSummary)

const amount = money.refine((value) => value.gte(0), "Must be 0 or more")

// What a client sends for a line. unitCost, taxRate and the amounts are always set by the server. Invoice lines too.
export const quotationItemInput = z
  .object({
    productId,
    description: z.string().trim().min(1).max(500).optional().describe("Defaults to the product title"),
    quantity: z.number().int().min(1),
    unitPrice: amount.optional().describe("Defaults to the product price"),
    discountType: discountType.default("none"),
    discountValue: amount.prefault(0),
  })
  .superRefine(({ discountType, discountValue }, ctx) => {
    if (discountType === "none" && !discountValue.isZero()) {
      ctx.addIssue({ code: "custom", path: ["discountValue"], message: "Must be 0 when discountType is none" })
    }
    if (discountType === "percentage" && discountValue.gt(100)) {
      ctx.addIssue({ code: "custom", path: ["discountValue"], message: "A percentage can't be more than 100" })
    }
  })

// Ids from modules that aren't built yet (see quotations.types.ts), so any text for now.
const referenceId = (what: string) => z.string().trim().min(1).max(100).nullable().describe(`${what} (module not built yet: not checked)`)
// Links: the server copies the number (quotations.references.ts).
export const referenceLink = (what: string) => z.number().int().positive().max(2147483647).nullable().describe(what)

// Totals, status and the audit columns aren't here: zod drops them from a request.
const quotationFields = z.object({
  customerId,
  salesManagerId: userId.describe("One of GET /quotations/sales-managers"),
  quotationDate: dateOnly,
  validUntil: dateOnly.nullable(),
  notes: z.string().trim().min(1).max(2000).nullable(),
  terms: z.string().trim().min(1).max(5000).nullable(),
  type: quotationType,
  repairReceiveNoteId: referenceId("Repair received note, service only"),
  troubleshootId: referenceId("Troubleshoot, warranty only"),
  oldInvoiceId: referenceLink("Id of the finalized invoice the item was sold on; service and warranty"),
  oldSerialItemId: referenceLink("Id of the unit (GET /serial-items); service and warranty"),
  productModel: z.string().trim().min(1).max(200).nullable().describe("Product model, typed by the user; warranty only"),
  paymentTerms: paymentTerms.nullable(),
  deliveryLocation: z.string().trim().min(1).max(500).nullable().describe("Where to deliver, typed by the user; any type"),
  serviceCharge: amount.nullable().describe("Required on a service quotation, null on the others"),
  isPreOrdered: z.boolean().describe("Sales quotations only"),
  items: z
    .array(quotationItemInput)
    .max(200)
    .describe("In display order; at least one on sales and warranty, none on service. On update, replaces every line"),
})

export const createQuotationBody = quotationFields
  .extend({
    quotationDate: dateOnly.optional().describe("Defaults to today in the company timezone"),
    validUntil: quotationFields.shape.validUntil.default(null),
    notes: quotationFields.shape.notes.default(null),
    terms: quotationFields.shape.terms.default(null),
    type: quotationType.default("sales"),
    repairReceiveNoteId: quotationFields.shape.repairReceiveNoteId.default(null),
    troubleshootId: quotationFields.shape.troubleshootId.default(null),
    oldInvoiceId: quotationFields.shape.oldInvoiceId.default(null),
    oldSerialItemId: quotationFields.shape.oldSerialItemId.default(null),
    productModel: quotationFields.shape.productModel.default(null),
    paymentTerms: quotationFields.shape.paymentTerms.default(null),
    deliveryLocation: quotationFields.shape.deliveryLocation.default(null),
    serviceCharge: quotationFields.shape.serviceCharge.default(null),
    isPreOrdered: quotationFields.shape.isPreOrdered.default(false),
    items: quotationFields.shape.items.default([]),
  })
  // An update is checked in the service, against the saved quotation.
  .superRefine((body, ctx) => {
    for (const field of fieldsNotAllowed(body.type, body)) {
      ctx.addIssue({ code: "custom", path: [field], message: `Must be null for a ${body.type} quotation` })
    }
    const content = { lineCount: body.items.length, hasServiceCharge: body.serviceCharge !== null, isPreOrdered: body.isPreOrdered }
    for (const [field, message] of Object.entries(contentProblems(body.type, content))) {
      ctx.addIssue({ code: "custom", path: [field], message })
    }
  })

// From the fields without defaults (see the pitfall in AGENTS.md).
export const updateQuotationBody = quotationFields
  .extend({
    status: settableStatus.describe("active, cancelled, creditConfirmed or paymentConfirmed"),
    isDeleted: z.boolean().describe("true = deleted: hidden from lists by default"),
  })
  .partial()

export type ListQuotationsQuery = z.infer<typeof listQuotationsQuery>
export type CreateQuotationBody = z.infer<typeof createQuotationBody>
export type UpdateQuotationBody = z.infer<typeof updateQuotationBody>
export type QuotationItemInput = z.infer<typeof quotationItemInput>
