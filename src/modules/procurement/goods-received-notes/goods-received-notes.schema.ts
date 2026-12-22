import { z } from "zod"
import { dateOnly } from "#http/fields.js"
import { documentListLimit, onlySearchesAbove100, pageQuery, pageResult, searchText } from "#http/pagination.js"
import { purchaseOrderStatus } from "#modules/procurement/purchase-orders/purchase-orders.schema.js"
import { unitInput } from "#modules/warehouse/serial-items/serial-items.schema.js"
import { pickedWarehouseId } from "#modules/warehouse/warehouses/warehouses.schema.js"

const supplierId = z.string().regex(/^SUP\d{5,}$/, "Must be a supplier id like SUP00001")
const productId = z.string().regex(/^PROD\d{6,}$/, "Must be a product id like PROD000001")
// Integer ids: anything above 2^31 − 1 can't exist (and would fail in Prisma, not 404).
const intId = z.coerce.number().int().positive().max(2147483647)

export const goodsReceivedNoteIdParams = z.object({ id: intId })

export const orderParams = z.object({ internalRequisitionId: intId })

export const deliveryNoParams = goodsReceivedNoteIdParams.extend({ deliveryNo: intId })

export const goodsReceivedNoteStatus = z
  .enum(["draft", "partiallyCompleted", "completed", "completedIncomplete", "cancelled"])
  .describe(
    "draft: deliveries entered, nothing in stock; partiallyCompleted: marked, what was entered is in stock, still " +
      "editable; completed / completedIncomplete (with incompleteReason): final; cancelled: a draft that was cancelled",
  )

const party = z.object({ id: z.string(), name: z.string() })
const product = z.object({
  sku: z.string(),
  title: z.string(),
  imageUrl: z.string().nullable(),
  trackingType: z.enum(["quantity", "serial"]),
})

export const goodsReceivedNoteItem = z.object({
  id: z.number().int(),
  lineNo: z.number().int(),
  productId: z.string(),
  product,
  orderedQuantity: z.number().int().describe("The order line's quantity (the PO's, or the international IR's)"),
  receivedQuantity: z.number().int().describe("Entered so far, over every delivery, in stock or not yet"),
  stockedQuantity: z.number().int().describe("Of receivedQuantity, what is in stock (deliveries marked partially completed or completed)"),
  shortQuantity: z.number().int().describe("orderedQuantity − receivedQuantity when less arrived, else 0 (shown as Short −N)"),
  excessQuantity: z.number().int().describe("receivedQuantity − orderedQuantity when more arrived, else 0 (shown as Excess +N)"),
  excessReason: z.string().nullable().describe("Why more than ordered arrived; set whenever excessQuantity > 0"),
  serialsEntered: z.number().int().describe("Serial-tracked: units entered so far (0 for a quantity-tracked line)"),
  serialsMissing: z
    .number()
    .int()
    .describe("Serial-tracked: the serials that can still be added (optional), stockedQuantity − serialsEntered, leaving out imported deliveries"),
})

export const goodsReceivedNoteDelivery = z.object({
  id: z.number().int(),
  deliveryNo: z.number().int(),
  receivedDate: dateOnly,
  supplierInvoiceNumber: z.string().nullable(),
  remarks: z.string().nullable(),
  isImported: z.boolean().describe("Recorded in the old system: already in stock there, so its units aren't asked for serials, and it can't be edited"),
  stockedAt: z.date().nullable().describe("When its goods went into stock; null while it is only entered (no stock moved)"),
  warehouseId: z.number().int().describe("Where the goods arrived (GET /warehouses has its name)"),
  items: z.array(
    z.object({
      productId: z.string(),
      product: z.object({ sku: z.string(), title: z.string() }),
      quantity: z.number().int(),
      remarks: z.string().nullable(),
    }),
  ),
  creator: party.nullable(),
  createdAt: z.date(),
})

// The IR a GRN receives against, with its PO when it's local.
const requisitionRef = z.object({
  id: z.number().int(),
  internalRequisitionNumber: z.string(),
  isInternational: z.boolean(),
  purchaseOrder: z.object({ id: z.number().int(), purchaseOrderNumber: z.string() }).nullable(),
})

// A list row: the GRN without its lines.
export const goodsReceivedNoteSummary = z.object({
  id: z.number().int(),
  grnNumber: z.string().describe("GPGRN-0001, GPGRN-0002, …"),
  internalRequisitionId: z.number().int(),
  internalRequisition: requisitionRef,
  supplierId: z.string(),
  supplier: party.extend({ code: z.string() }),
  status: goodsReceivedNoteStatus,
  deliveries: z
    .array(z.object({ deliveryNo: z.number().int(), receivedDate: dateOnly, supplierInvoiceNumber: z.string().nullable() }))
    .describe("Its deliveries, oldest first"),
  branchId: z.number().int().describe("The branch of the user who made it; GET /branches has its name"),
  createdBy: z.string().nullable().describe("Prepared by"),
  creator: party.nullable(),
  createdAt: z.date(),
  modifiedBy: z.string().nullable(),
  modifiedAt: z.date().nullable(),
  isDeleted: z.boolean(),
})

// The detail also carries what the printed GRN shows.
export const goodsReceivedNote = goodsReceivedNoteSummary.extend({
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
  items: z.array(goodsReceivedNoteItem),
  deliveries: z.array(goodsReceivedNoteDelivery),
  missesSerials: z.boolean().describe("A serial-tracked line has fewer serials than it has in stock (optional, blocks nothing)"),
  incompleteReason: z.string().nullable().describe("Why it was completed with goods still short (completedIncomplete only)"),
  cancelReason: z.string().nullable(),
  canceller: party.nullable(),
  cancelledAt: z.date().nullable(),
})

export const goodsReceivedNotePage = pageResult(goodsReceivedNoteSummary)

export const goodsReceivedNoteIdsQuery = z.object({
  ids: z
    .string()
    .regex(/^[1-9]\d*(,[1-9]\d*)*$/, "Comma-separated GRN ids")
    .transform((text) => [...new Set(text.split(",").map(Number))])
    .pipe(z.array(z.number().int().max(2147483647)).max(100))
    .describe("Comma-separated GRN ids, at most 100"),
})

export const goodsReceivedNoteSummaryList = z.array(goodsReceivedNoteSummary)

// What an order (an IR, with its PO when local) has received so far, for the GRN form and the IR and PO pages.
export const orderReceipt = z.object({
  internalRequisitionId: z.number().int(),
  internalRequisitionNumber: z.string(),
  isInternational: z.boolean(),
  purchaseOrder: z.object({ id: z.number().int(), purchaseOrderNumber: z.string(), status: purchaseOrderStatus }).nullable(),
  supplier: party.extend({ code: z.string() }),
  lines: z
    .array(
      z.object({
        productId: z.string(),
        product,
        orderedQuantity: z.number().int(),
        receivedQuantity: z.number().int().describe("Entered so far on the order's GRN"),
      }),
    )
    .describe("The PO's lines (local IR; none until it has one) or the IR's (international), in order"),
  goodsReceivedNote: z
    .object({ id: z.number().int(), grnNumber: z.string(), status: goodsReceivedNoteStatus })
    .nullable()
    .describe("The order's GRN, once it is created"),
  blockedReason: z.string().nullable().describe("Why the order's GRN can't be created now; null when it can"),
})

export const listGoodsReceivedNotesQuery = pageQuery.extend({
  limit: documentListLimit,
  q: searchText
    .optional()
    .describe("Every word (3+ characters) must match part of the GRN, IR or PO number, the supplier's code or name, or a supplier invoice number"),
  since: dateOnly.optional().describe("Created on or after this day (UTC), plus every older one still open (draft or partially completed): a list's usual window"),
  status: goodsReceivedNoteStatus.optional(),
  supplierId: supplierId.optional(),
}).refine(...onlySearchesAbove100)

// What a client sends for a delivery: what came of each product (0 or more; lines with 0 aren't stored).
export const deliveryItemInput = z.object({
  productId,
  quantity: z.number().int().min(0).max(1_000_000).describe("Any quantity; more than ordered needs excessReason"),
  remarks: z.string().trim().min(1).max(500).nullable().default(null),
  excessReason: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .optional()
    .describe("Why more than ordered arrived; required when the line's total goes over its ordered quantity (kept once given)"),
})

export const deliveryBody = z.object({
  warehouseId: pickedWarehouseId.describe("Where the goods arrived; they go into its stock when the GRN is marked partially completed or completed"),
  receivedDate: dateOnly.optional().describe("Defaults to today"),
  supplierInvoiceNumber: z.string().trim().min(1).max(100).nullable().default(null),
  remarks: z.string().trim().min(1).max(500).nullable().default(null),
  items: z
    .array(deliveryItemInput)
    .min(1, "Add what came")
    .max(200)
    .refine((items) => new Set(items.map((item) => item.productId)).size === items.length, "Each product can be on one line only")
    .refine((items) => items.some((item) => item.quantity > 0), "Receive at least one product"),
})

export const reasonBody = z.object({ reason: z.string().trim().min(1, "Give a reason").max(500) })

export const addSerialsBody = z.object({
  warehouseId: pickedWarehouseId.describe("Where the units are; each goes into its stock"),
  productId,
  units: z
    .array(unitInput)
    .min(1)
    .max(500)
    .describe("Serials for units of a serial-tracked line already in stock, at most its serials still missing"),
})

export type ListGoodsReceivedNotesQuery = z.infer<typeof listGoodsReceivedNotesQuery>
export type DeliveryBody = z.infer<typeof deliveryBody>
export type AddSerialsBody = z.infer<typeof addSerialsBody>
