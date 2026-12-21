import { z } from "zod"
import { money, dateOnly } from "#http/fields.js"
import { pageQuery, pageResult } from "#http/pagination.js"
import { internalRequisitionStatus } from "#modules/procurement/internal-requisitions/internal-requisitions.schema.js"
import { purchaseOrderStatus } from "#modules/procurement/purchase-orders/purchase-orders.schema.js"
import { goodsReceivedNoteStatus } from "#modules/procurement/goods-received-notes/goods-received-notes.schema.js"
import { PROCUREMENT_STAGES, PROCUREMENT_STEPS } from "./purchase-overview.rules.lifecycle.js"

// Integer ids: anything above 2^31 − 1 can't exist (and would fail in Prisma, not 404).
const intId = z.coerce.number().int().positive().max(2147483647)

/** An order is identified by its internal requisition's id. */
export const procurementOrderIdParams = z.object({ id: intId })

export const listProcurementOrdersQuery = pageQuery.extend({
  q: z
    .string()
    .max(200)
    .optional()
    .describe(
      "Any part of the requisition, purchase order or GRN number, a supplier invoice number, or the supplier's name or " +
        "code. A day (2026-11-19, 19/11/2026, 19 Nov 2026) or a month (2026-11, Nov 2026) also finds the orders with " +
        "a requisition, purchase order or delivery on it; an amount (245000, 245,000.00) the purchase orders with that total",
    ),
  sort: z
    .enum(["requisition", "purchaseOrder", "receipt"])
    .default("requisition")
    .describe(
      "Newest first by: requisition = the requisition (default); purchaseOrder = purchase order date; receipt = latest " +
        "delivery's received date. Orders without that document come last",
    ),
  show: z
    .enum(["all", "ordered", "received"])
    .default("all")
    .describe("ordered = orders with a purchase order; received = orders with a GRN (goods received)"),
  branch: intId
    .optional()
    .describe("Only the orders whose requisition was made at this branch (its id, from GET /branches); every branch when left out"),
})

const party = z.object({ id: z.string(), name: z.string() })
const supplier = party.extend({ code: z.string() })

const procurementStep = z.object({
  key: z.enum(PROCUREMENT_STEPS),
  state: z.enum(["done", "current", "stopped", "pending"]).describe("stopped = rejected or cancelled at this step"),
  at: z.date().nullable().describe("When it was reached, where a document records it"),
  by: z.string().nullable().describe("Who did it, where a document records it"),
})

const purchaseOrderRef = z.object({
  id: z.number().int(),
  purchaseOrderNumber: z.string(),
  purchaseOrderDate: dateOnly,
  status: purchaseOrderStatus,
  grandTotal: money,
})

const goodsReceivedNoteRef = z.object({
  id: z.number().int(),
  grnNumber: z.string(),
  status: goodsReceivedNoteStatus,
})

// A list row.
export const procurementOrderSummary = z.object({
  id: z.number().int().describe("The internal requisition's id"),
  orderNumber: z.string().describe("The internal requisition's number, GPIR-0001"),
  status: internalRequisitionStatus.describe("The internal requisition's status"),
  isInternational: z.boolean().describe("International requisitions have no purchase order"),
  createdAt: z.date(),
  branchId: z.number().int().describe("The internal requisition's branch; GET /branches has its name"),
  eta: dateOnly.nullable(),
  supplier: supplier.describe("The purchase order's supplier, else the requisition's"),
  purchaseOrder: purchaseOrderRef.nullable(),
  goodsReceivedNote: goodsReceivedNoteRef.nullable(),
  supplierInvoiceNumbers: z.array(z.string()).describe("From the deliveries, in the order they arrived"),
  quantities: z.object({
    ordered: z.number().int(),
    received: z.number().int(),
    outstanding: z.number().int(),
  }),
  lastReceivedDate: dateOnly.nullable(),
  stage: z.enum(PROCUREMENT_STAGES).describe("Where the order is; see purchase-overview.rules.lifecycle.ts"),
  steps: z.array(procurementStep).describe("The steps this order goes through, in order"),
})

export const procurementOrderPage = pageResult(procurementOrderSummary)

const approval = z.object({
  document: z.enum(["requisition", "purchaseOrder"]),
  decision: z.enum(["approved", "rejected", "requested", "withdrawn"]).describe("only approved and rejected here; the others are an invoice's cancel request"),
  isAutomatic: z.boolean().describe("Approved on save, because approval was off"),
  reason: z.string().nullable(),
  createdAt: z.date(),
  creator: party.nullable(),
})

const delivery = z.object({
  deliveryNo: z.number().int(),
  receivedDate: dateOnly,
  supplierInvoiceNumber: z.string().nullable(),
  remarks: z.string().nullable(),
  isImported: z.boolean(),
  createdAt: z.date(),
  creator: party.nullable(),
})

const line = z.object({
  lineNo: z.number().int(),
  productId: z.string(),
  sku: z.string(),
  title: z.string(),
  orderedQuantity: z.number().int(),
  receivedQuantity: z.number().int(),
  outstandingQuantity: z.number().int(),
  unitPrice: money.nullable().describe("Purchase order lines only"),
  lineTotal: money.nullable().describe("Purchase order lines only"),
})

// One order with everything its documents say.
export const procurementOrder = procurementOrderSummary.extend({
  creator: party.nullable(),
  cancelReason: z.string().nullable(),
  cancelledAt: z.date().nullable(),
  purchaseOrder: purchaseOrderRef
    .extend({
      supplier,
      comments: z.string().nullable(),
      remarks: z.string().nullable(),
      subtotal: money,
      discountTotal: money,
      taxTotal: money,
      createdAt: z.date(),
      creator: party.nullable(),
      cancelReason: z.string().nullable(),
      cancelledAt: z.date().nullable(),
    })
    .nullable(),
  approvals: z.array(approval).describe("Every approve and reject decision on the requisition and its purchase order, oldest first"),
  deliveries: z.array(delivery),
  lines: z.array(line).describe("The order lines: the purchase order's (the requisition's until it has one, and for an international one)"),
  linesFrom: z.enum(["purchaseOrder", "requisition"]),
})

export type ListProcurementOrdersQuery = z.infer<typeof listProcurementOrdersQuery>
