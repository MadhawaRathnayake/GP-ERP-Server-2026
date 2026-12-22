import { z } from "zod"
import { dateOnly } from "#http/fields.js"
import { pageQuery, pageResult, documentListLimit, onlySearchesAbove100, searchText } from "#http/pagination.js"
import { approvalList } from "#modules/admin/approvals/approvals.schema.js"
import { purchaseOrderStatus } from "#modules/procurement/purchase-orders/purchase-orders.schema.js"
import { goodsReceivedNoteStatus } from "#modules/procurement/goods-received-notes/goods-received-notes.schema.js"

const supplierId = z.string().regex(/^SUP\d{5,}$/, "Must be a supplier id like SUP00001")
const productId = z.string().regex(/^PROD\d{6,}$/, "Must be a product id like PROD000001")
// Integer ids: anything above 2^31 − 1 can't exist (and would fail in Prisma, not 404).
const intId = z.coerce.number().int().positive().max(2147483647)

export const internalRequisitionIdParams = z.object({ id: intId })

export const internalRequisitionStatus = z
  .enum(["pending", "approved", "rejected", "poCreated", "grnCreated", "cancelled", "cancelledAfterApproved", "cancelledAfterFinalized"])
  .describe(
    "pending → approved | rejected (or approved on save when approval is off). Editing a rejected one → pending. " +
      "approved → poCreated (local, its PO made) or grnCreated (international, its GRN made). Cancelling: " +
      "cancelled (pending or rejected), cancelledAfterApproved, cancelledAfterFinalized (once its PO or GRN is cancelled)",
  )

const party = z.object({ id: z.string(), name: z.string() })

export const internalRequisitionItem = z.object({
  id: z.number().int(),
  lineNo: z.number().int(),
  productId: z.string(),
  product: z.object({ sku: z.string(), title: z.string(), imageUrl: z.string().nullable() }),
  quantity: z.number().int().describe("The order quantity"),
  stockInHand: z.number().int().describe("Product stock in hand when the line was saved (the old \"Available Qty\")"),
})

// A list row: the IR without its lines.
export const internalRequisitionSummary = z.object({
  id: z.number().int(),
  internalRequisitionNumber: z.string().describe("GPIR-0001, GPIR-0002, …"),
  supplierId: z.string(),
  supplier: party.extend({ code: z.string() }),
  status: internalRequisitionStatus,
  isInternational: z.boolean().describe("No purchase order: the printed IR is the document, and the GRN is made from it"),
  eta: dateOnly.nullable().describe("Expected arrival"),
  cancelReason: z.string().nullable(),
  cancelledBy: z.string().nullable(),
  cancelledAt: z.date().nullable(),
  branchId: z.number().int().describe("The branch of the user who made it; GET /branches has its name"),
  createdBy: z.string().nullable().describe("Prepared by"),
  creator: party.nullable(),
  createdAt: z.date().describe("The IR date"),
  modifiedBy: z.string().nullable(),
  modifiedAt: z.date().nullable(),
  isDeleted: z.boolean(),
})

export const internalRequisition = internalRequisitionSummary.extend({
  supplier: party.extend({
    code: z.string(),
    vatNumber: z.string().nullable(),
    email: z.string().nullable(),
    phones: z.array(z.string()),
    houseNumber: z.string().nullable(),
    street: z.string().nullable(),
    city: z.string().nullable(),
    district: z.string().nullable(),
    province: z.string().nullable(),
    country: z.string(),
  }),
  purchaseOrder: z
    .object({ id: z.number().int(), purchaseOrderNumber: z.string(), status: purchaseOrderStatus })
    .nullable()
    .describe("Local IRs: their purchase order, once made"),
  goodsReceivedNotes: z
    .array(z.object({ id: z.number().int(), grnNumber: z.string(), status: goodsReceivedNoteStatus }))
    .describe("Its GRN, once made (at most one)"),
  items: z.array(internalRequisitionItem),
  canceller: party.nullable(),
  approvals: approvalList,
  approvedAutomatically: z.boolean().describe("Saved while approval was off: it has no Approved step (decision 8)"),
})

export const internalRequisitionPage = pageResult(internalRequisitionSummary)

export const internalRequisitionIdsQuery = z.object({
  ids: z
    .string()
    .regex(/^[1-9]\d*(,[1-9]\d*)*$/, "Comma-separated internal requisition ids")
    .transform((text) => [...new Set(text.split(",").map(Number))])
    .pipe(z.array(z.number().int().max(2147483647)).max(100))
    .describe("Comma-separated internal requisition ids, at most 100"),
})

export const internalRequisitionSummaryList = z.array(internalRequisitionSummary)

export const listInternalRequisitionsQuery = pageQuery.extend({
  limit: documentListLimit,
  q: searchText
    .optional().describe("Every word (3+ characters) must match part of the IR number or the supplier's code or name"),
  since: dateOnly.optional().describe("Created on or after this day (UTC), plus every older one still open (pending, or approved and goods still to arrive): a list's usual window"),
  status: internalRequisitionStatus.optional(),
  supplierId: supplierId.optional(),
}).refine(...onlySearchesAbove100)

export const internalRequisitionItemInput = z.object({
  productId,
  quantity: z.number().int().min(1).max(1_000_000),
})

const internalRequisitionFields = z.object({
  supplierId,
  isInternational: z.boolean(),
  eta: dateOnly.nullable(),
  items: z
    .array(internalRequisitionItemInput)
    .min(1, "Add at least one product")
    .max(200)
    .refine((items) => new Set(items.map((item) => item.productId)).size === items.length, "Each product can be on one line only")
    .describe("In display order. On update, replaces every line"),
})

export const createInternalRequisitionBody = internalRequisitionFields.extend({
  isInternational: internalRequisitionFields.shape.isInternational.default(false),
  eta: internalRequisitionFields.shape.eta.default(null),
})

// Pending and rejected only. From the fields without defaults (see the pitfall in AGENTS.md).
export const updateInternalRequisitionBody = internalRequisitionFields.partial()

export const cancelInternalRequisitionBody = z.object({ reason: z.string().trim().min(1, "Give a reason").max(500) })

export type ListInternalRequisitionsQuery = z.infer<typeof listInternalRequisitionsQuery>
export type InternalRequisitionItemInput = z.infer<typeof internalRequisitionItemInput>
export type CreateInternalRequisitionBody = z.infer<typeof createInternalRequisitionBody>
export type UpdateInternalRequisitionBody = z.infer<typeof updateInternalRequisitionBody>
