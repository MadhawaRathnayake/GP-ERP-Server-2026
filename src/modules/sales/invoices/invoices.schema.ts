import { z } from "zod"
import { money, dateOnly } from "#http/fields.js"
import { pageQuery, pageResult, documentListLimit, onlySearchesAbove100, searchText } from "#http/pagination.js"
import { discountType, quotationItemInput, invoiceType, quotationStatus, calculationVersion, expectedGrandTotal } from "#modules/sales/quotations/quotations.schema.js"
import { vatMethod } from "#modules/admin/settings/settings.schema.js"
import { trackingType } from "#modules/master-data/products/products.schema.js"
import { pickedWarehouseId } from "#modules/warehouse/warehouses/warehouses.schema.js"
import { deliveryNoteStatus } from "#modules/sales/delivery-notes/delivery-notes.schema.js"
import { approvalList } from "#modules/admin/approvals/approvals.schema.js"
import { paymentProblems } from "./invoices.rules.js"

const customerId = z.string().regex(/^CUST\d{6,}$/, "Must be a customer id like CUST000001")
const userId = z.string().regex(/^USER\d{5,}$/, "Must be a user id like USER00001")
// Integer ids: anything above 2^31 − 1 can't exist (and would fail in Prisma, not 404).
const intId = z.coerce.number().int().positive().max(2147483647)

export const invoiceIdParams = z.object({ id: intId })

export const invoiceStatus = z
  .enum(["draft", "prepared", "paymentConfirmed", "creditConfirmed", "finalized", "cancelled", "cancelledAfterPrepared", "cancelledAfterFinalized"])
  .describe(
    "A sale: draft → prepared (its units scanned and item preparer added) → finalized (numbered; stock committed). A " +
      "repair invoice is paymentConfirmed or creditConfirmed in between instead. Cancelling names the stage: cancelled " +
      "(draft or confirmed), cancelledAfterPrepared, cancelledAfterFinalized (only once its delivery note is cancelled)",
  )

export const paymentMethod = z.enum(["cash", "credit", "cheque", "bankTransfer"])

const party = z.object({ id: z.string(), name: z.string() })

export const invoiceItem = z.object({
  id: z.number().int(),
  lineNo: z.number().int(),
  productId: z.string(),
  product: z.object({
    sku: z.string(),
    title: z.string(),
    description: z.string().nullable(),
    imageUrl: z.string().nullable(),
    warrantyMonths: z.number().int(),
    trackingType: z.enum(["quantity", "serial"]),
  }),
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
  warrantyMonths: z.number().int().describe("The product's warranty when the line was saved"),
  warrantyEndsAt: dateOnly.nullable().describe("Set on finalize (warranty starts on the invoice); null before, or without warranty"),
  warrantyChoice: z
    .enum(["rest", "full", "other", "none"])
    .nullable()
    .describe("A warranty claim's line only: the rest of the faulty unit's warranty, a new full one, other months, or none"),
  warrantyReason: z.string().nullable().describe("Why, for other and none"),
  trackingType: trackingType.describe(
    "The product's when the line was first made: serial needs a scanned unit for every unit before finalize, quantity may have some",
  ),
})

// A unit scanned for a line: picked on the draft, sold once finalized.
export const invoiceSerialPick = z.object({
  productId: z.string(),
  serialItem: z.object({
    id: z.number().int(),
    serialNumber: z.string(),
    palletNumber: z.string().nullable(),
    warehouseId: z.number().int().nullable().describe("Where it was scanned (all of an invoice's units are scanned in one); null once issued"),
    accessories: z.array(z.object({ serialNumber: z.string(), accessory: z.object({ name: z.string() }) })),
  }),
})

// A list row: the invoice without its lines.
export const invoiceSummary = z.object({
  id: z.number().int(),
  draftNumber: z.string().describe("26NOV_GP01_3-draft, given on create"),
  invoiceNumber: z.string().nullable().describe("26NOV_GP01_14, given on finalize; show it, else draftNumber"),
  status: invoiceStatus,
  quotationId: z.number().int().nullable().describe("null for an invoice made without a quotation"),
  quotation: z.object({ id: z.number().int(), quotationNumber: z.string() }).nullable(),
  customerId: z.string(),
  customer: party.extend({ code: z.string() }),
  salesManagerId: z.string(),
  salesManager: party,
  type: invoiceType,
  repairReceiveNoteId: z.string().nullable(),
  troubleshootId: z.string().nullable(),
  oldInvoiceId: z.number().int().nullable().describe("Service and warranty: the invoice the item was sold on"),
  oldInvoiceNumber: z.string().nullable().describe("Its number; old-system text without a link on imported invoices"),
  oldSerialItemId: z.number().int().nullable().describe("Service and warranty: the unit it is about"),
  oldSerialNumber: z.string().nullable().describe("Its serial; old-system text without a link on imported invoices"),
  productModel: z.string().nullable(),
  deliveryLocation: z.string().nullable(),
  paymentMethod: paymentMethod.nullable(),
  paymentDetails: z.string().nullable(),
  dueDate: dateOnly,
  serviceCharge: money.nullable().describe("Imported old service and warranty invoices only: their charge; null on a sale"),
  serviceTaxRate: money.nullable(),
  subtotal: money,
  discountTotal: money,
  taxTotal: money,
  grandTotal: money,
  vatMethod: vatMethod.describe("How its lines' VAT rates were chosen (docs/decisions/document-amounts.md A2)"),
  calculationVersion,
  notes: z.string().nullable(),
  finalizedBy: z.string().nullable(),
  finalizedAt: z.date().nullable(),
  cancelledBy: z.string().nullable(),
  cancelledAt: z.date().nullable(),
  cancelReason: z.string().nullable().describe("Why it was cancelled, or why a waiting request asks to"),
  cancelRequestedBy: z.string().nullable().describe("Who asked to cancel it (Admin → Approvals: Invoice cancellations); kept once approved"),
  cancelRequestedAt: z.date().nullable().describe("Set while a request waits (status not cancelled) and once approved"),
  itemPreparerId: z.string().nullable().describe("Who prepared the goods; a sales invoice needs one to be finalized"),
  isImported: z.boolean().describe("Imported from the old system: read only, can't be cancelled (409 INVOICE_IMPORTED)"),
  branchId: z.number().int().describe("The branch of the user who made it; GET /branches has its name"),
  createdBy: z.string().nullable(),
  createdAt: z.date(),
  modifiedBy: z.string().nullable(),
  modifiedAt: z.date().nullable(),
  isDeleted: z.boolean(),
})

// What the printed invoice shows about the customer.
export const documentCustomer = party.extend({
  code: z.string(),
  email: z.string().nullable(),
  phones: z.array(z.string()),
  houseNumber: z.string().nullable(),
  street: z.string().nullable(),
  city: z.string().nullable(),
  district: z.string().nullable(),
  country: z.string(),
  vatNumber: z.string().nullable(),
  tinNumber: z.string().nullable(),
})

// The quotation's own figures, to compare with the invoice's.
const quotationLine = z.object({
  productId: z.string(),
  quantity: z.number().int(),
  unitPrice: money,
  unitCost: money,
  discountAmount: money,
  lineTotal: money,
  taxRate: money.describe("The VAT percent an invoice line for this product keeps (docs/plans/document-amounts.md D8)"),
})

export const invoice = invoiceSummary.extend({
  customer: documentCustomer,
  items: z.array(invoiceItem),
  serialPicks: z.array(invoiceSerialPick).describe("Scanned units of the serial-tracked lines"),
  quotation: z
    .object({
      id: z.number().int(),
      quotationNumber: z.string(),
      status: quotationStatus,
      grandTotal: money,
      vatMethod: vatMethod.describe("The method a product added to the invoice that wasn't quoted follows"),
      createdAt: z.date(),
      items: z.array(quotationLine),
    })
    .nullable(),
  deliveryNote: z
    .object({ id: z.number().int(), deliveryNoteNumber: z.string(), status: deliveryNoteStatus })
    .nullable()
    .describe("Made on finalize; an imported old invoice may have none"),
  creator: party.nullable(),
  finalizer: party.nullable(),
  canceller: party.nullable(),
  cancelRequester: party.nullable(),
  itemPreparer: party.nullable(),
  cancelApprovals: approvalList.describe("Decisions on requests to cancel it, oldest first (screen INVOICE_CANCELLATIONS)"),
})

export const invoicePage = pageResult(invoiceSummary)

export const listInvoicesQuery = pageQuery.extend({
  limit: documentListLimit,
  q: searchText
    .optional()
    .describe("Every word (3+ characters) must match part of the invoice or draft number, the quotation number or the customer's code or name"),
  since: dateOnly.optional().describe("Created on or after this day (UTC), plus every older one still open (drafts): a list's usual window"),
  status: invoiceStatus.optional(),
  type: invoiceType.optional().describe("service and warranty: imported old invoices"),
  customerId: customerId.optional(),
  quotationId: intId.optional(),
  cancelRequested: z.stringbool().default(false).describe("Only the invoices whose request to cancel waits for a decision"),
}).refine(...onlySearchesAbove100)

export const invoiceIdsQuery = z.object({
  ids: z
    .string()
    .regex(/^[1-9]\d*(,[1-9]\d*)*$/, "Comma-separated invoice ids")
    .transform((text) => [...new Set(text.split(",").map(Number))])
    .pipe(z.array(z.number().int().max(2147483647)).max(100))
    .describe("Comma-separated invoice ids, at most 100"),
})

export const invoiceSummaryList = z.array(invoiceSummary)

// What can change on a draft: payment, notes and the lines. The header comes from the quotation.
const invoiceFields = z.object({
  paymentMethod,
  paymentDetails: z.string().trim().min(1).max(200).nullable().describe("Cheque number and bank, or the bank of a transfer"),
  dueDate: dateOnly,
  notes: z.string().trim().min(1).max(2000).nullable(),
  items: z
    .array(quotationItemInput)
    .min(1, "Add at least one product")
    .max(200)
    .describe("In display order; on update, replaces every line"),
  expectedGrandTotal,
})

// Payment details only go with a cheque or a transfer. An update is checked in the service, against the saved draft.
function paymentFits(body: { paymentMethod: z.infer<typeof paymentMethod>; paymentDetails: string | null }, ctx: z.RefinementCtx) {
  for (const [field, message] of Object.entries(paymentProblems("sales", body.paymentMethod, body.paymentDetails))) {
    ctx.addIssue({ code: "custom", path: [field], message })
  }
}

const optionalFields = {
  paymentDetails: invoiceFields.shape.paymentDetails.default(null),
  notes: invoiceFields.shape.notes.default(null),
}

// The customer, sales manager, payment terms and delivery location are copied from the quotation.
export const createInvoiceBody = invoiceFields
  .extend({
    quotationId: intId.describe("A payment- or credit-confirmed quotation without an invoice"),
    ...optionalFields,
  })
  .superRefine(paymentFits)

// With INVOICES.CREATE_DIRECT: the header is sent instead of copied from a quotation.
export const createDirectInvoiceBody = invoiceFields
  .extend({
    ...optionalFields,
    customerId,
    salesManagerId: userId.describe("One of GET /invoices/sales-managers"),
    deliveryLocation: z.string().trim().min(1).max(500).nullable().default(null),
  })
  .superRefine(paymentFits)

// Drafts only. From the fields without defaults (see the pitfall in AGENTS.md).
export const updateInvoiceBody = invoiceFields.partial()

export const scanSerialBody = z.object({
  code: z.string().trim().min(1).max(100).describe("A unit's serial, one of its accessory serials, or a pallet number"),
  warehouseId: pickedWarehouseId.describe("The warehouse the worker scans in; all of an invoice's units are scanned in one"),
  newSerialProductId: z
    .string()
    .optional()
    .describe("Registers `code` as a new serial of this product on the invoice (the worker scanned it twice); only when no unit has it"),
})

export const scanSerialResult = z.object({
  added: z.array(z.object({ serialItemId: z.number().int(), serialNumber: z.string(), sku: z.string() })),
  skipped: z.number().int().describe("Units of a scanned pallet that couldn't be added (not on the invoice, line full, …)"),
  isNew: z.boolean().describe("The serial was registered by this scan"),
})

export const cancelInvoiceBody = z.object({ reason: z.string().trim().min(1, "Give a reason").max(500) })

export const setItemPreparerBody = z.object({ userId: userId.describe("One of GET /invoices/item-preparers") })

export const invoiceSerialParams = z.object({ id: intId, serialItemId: intId })

// ─── Finding the invoice an item was sold on (invoices.service.find.ts) ───

const findText = z.string().trim().min(3, "Type at least 3 characters").max(100)

export const findInvoicesQuery = z
  .object({
    reference: findText
      .optional()
      .describe(
        "Exactly a whole number, any case: a unit's serial, an accessory's serial, a pallet number, or an invoice, " +
          "quotation, delivery note or sales order number",
      ),
    number: findText.optional().describe("Part of any of the numbers `reference` matches"),
    customer: findText.optional().describe("Part of the customer's name or code, or their phone number in any format (6+ digits)"),
    product: findText.optional().describe("Part of the name or SKU of a product on the invoice"),
    from: dateOnly.optional().describe("Finalized on or after this day (company timezone)"),
    to: dateOnly.optional().describe("Finalized on or before this day (company timezone)"),
    amount: z
      .string()
      .trim()
      .transform((text) => text.replace(/,/g, ""))
      .pipe(z.string().regex(/^\d{1,12}(\.\d{1,2})?$/, "Must be an amount like 245000.50"))
      .optional()
      .describe("The invoice total exactly, e.g. 245000.50 (commas allowed)"),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .refine(({ reference, number, customer, product, from, to, amount }) => [reference, number, customer, product, from, to, amount].some(Boolean), {
    message: "Give at least one detail to search for",
  })
  .refine(({ from, to }) => !from || !to || from <= to, { message: "From must be on or before To", path: ["to"] })

const foundUnit = z.object({
  id: z.number().int(),
  serialNumber: z.string(),
  matched: z.boolean().describe("Its serial, an accessory's serial or its pallet matched `reference` or `number`"),
})

export const foundInvoice = z.object({
  id: z.number().int(),
  invoiceNumber: z.string().nullable(),
  type: invoiceType,
  finalizedAt: z.date().nullable().describe("The invoice date"),
  grandTotal: money,
  isImported: z.boolean().describe("Made in the old system"),
  branchId: z.number().int(),
  customer: z.object({ id: z.string(), code: z.string(), name: z.string(), phones: z.array(z.string()) }),
  salesOrder: z.object({ id: z.number().int(), orderNumber: z.string() }).nullable().describe("A sale's; null on a warranty claim's invoice"),
  warrantyClaim: z
    .object({ id: z.number().int(), troubleshootNumber: z.string() })
    .nullable()
    .describe("A warranty claim's invoice: the claim whose replacement unit was given on it"),
  quotation: z.object({ id: z.number().int(), quotationNumber: z.string() }).nullable(),
  deliveryNote: z
    .object({ id: z.number().int(), deliveryNoteNumber: z.string(), status: deliveryNoteStatus, issuedAt: z.date().nullable() })
    .nullable(),
  lines: z.array(
    z.object({
      id: z.number().int(),
      lineNo: z.number().int(),
      productId: z.string(),
      product: z.object({ sku: z.string(), title: z.string() }),
      description: z.string(),
      quantity: z.number().int(),
      unitPrice: money,
      lineTotal: money,
      warrantyEndsAt: dateOnly.nullable().describe("null without warranty"),
      unitCount: z.number().int().describe("Units of the product sold on the invoice"),
      matchedCount: z.number().int().describe("How many of them matched `reference` or `number`"),
      units: z.array(foundUnit).describe("At most 10: the matched units first, then the others by serial"),
    }),
  ),
})

export const foundInvoices = z.object({
  invoices: z.array(foundInvoice).describe("Finalized invoices of a sale or a warranty claim (not repair invoices), newest first"),
  total: z.number().int().describe("How many match; more than `invoices` holds when above `limit`"),
})

export type ListInvoicesQuery = z.infer<typeof listInvoicesQuery>
export type FindInvoicesQuery = z.infer<typeof findInvoicesQuery>
export type ScanSerialBody = z.infer<typeof scanSerialBody>
export type CreateInvoiceBody = z.infer<typeof createInvoiceBody>
export type CreateDirectInvoiceBody = z.infer<typeof createDirectInvoiceBody>
export type UpdateInvoiceBody = z.infer<typeof updateInvoiceBody>
