import { z } from "zod"
import { pageQuery, pageResult } from "#http/pagination.js"
import { approvalList } from "#modules/approvals/approvals.schema.js"
import { dateOnly, documentListLimit, onlySearchesAbove100, searchText } from "#modules/quotations/quotations.schema.js"
import { serialNumberText } from "#modules/serial-items/serial-items.schema.js"
import { pickedWarehouseId } from "#modules/warehouses/warehouses.schema.js"

const productId = z.string().regex(/^PROD\d{6,}$/, "Must be a product id like PROD000001")
// Integer ids: anything above 2^31 − 1 can't exist (and would fail in Prisma, not 404).
const intId = z.coerce.number().int().positive().max(2147483647)

export const stockTransferIdParams = z.object({ id: intId })

export const stockTransferStatus = z
  .enum(["pending", "approved", "rejected", "inTransit", "completed", "cancelled"])
  .describe(
    "pending → approved | rejected (or approved on save when approval is off); editing a rejected one → pending. The " +
      "first shipment → inTransit; completed once every line is fully sent and received. cancelled: stopped before anything was sent",
  )

const person = z.object({ id: z.string(), name: z.string() })

export const stockTransferItem = z.object({
  id: z.number().int(),
  lineNo: z.number().int(),
  productId: z.string(),
  product: z.object({ sku: z.string(), title: z.string(), imageUrl: z.string().nullable(), trackingType: z.enum(["quantity", "serial"]) }),
  quantity: z.number().int(),
  sentQuantity: z.number().int(),
  receivedQuantity: z.number().int().describe("In transit = sentQuantity − receivedQuantity"),
  invoiceId: z.number().int().nullable().describe("The finalized invoice whose committed stock this line moves"),
  invoice: z.object({ id: z.number().int(), invoiceNumber: z.string().nullable() }).nullable(),
  serialItems: z
    .array(
      z.object({
        serialItemId: z.number().int(),
        serialItem: z.object({ serialNumber: z.string() }),
        shipmentId: z.number().int(),
        receiptId: z.number().int().nullable().describe("null while in transit"),
      }),
    )
    .describe("The units sent on this line, with the shipment and receipt of each"),
})

const movedItem = z.object({ id: z.number().int(), stockTransferItemId: z.number().int(), quantity: z.number().int() })

/** A shipment or a receipt: who sent or received it, when, and how many of each line. */
const batch = z.object({
  id: z.number().int(),
  remarks: z.string().nullable(),
  items: z.array(movedItem),
  creator: person.nullable(),
  createdAt: z.date(),
})

// A list row: the transfer without its lines.
export const stockTransferSummary = z.object({
  id: z.number().int(),
  stockTransferNumber: z.string().describe("ST26DEC01000001"),
  fromWarehouseId: z.number().int().describe("Names from GET /api/v1/warehouses"),
  toWarehouseId: z.number().int(),
  status: stockTransferStatus,
  remarks: z.string().nullable(),
  cancelReason: z.string().nullable(),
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

export const stockTransfer = stockTransferSummary.extend({
  items: z.array(stockTransferItem),
  shipments: z.array(batch.extend({ shipmentNo: z.number().int() })),
  receipts: z.array(batch.extend({ receiptNo: z.number().int() })),
  canceller: person.nullable(),
  approvals: approvalList,
})

export const stockTransferPage = pageResult(stockTransferSummary)

export const stockTransferIdsQuery = z.object({
  ids: z
    .string()
    .regex(/^[1-9]\d*(,[1-9]\d*)*$/, "Comma-separated stock transfer ids")
    .transform((text) => [...new Set(text.split(",").map(Number))])
    .pipe(z.array(z.number().int().max(2147483647)).max(100))
    .describe("Comma-separated stock transfer ids, at most 100"),
})

export const stockTransferSummaryList = z.array(stockTransferSummary)

export const listStockTransfersQuery = pageQuery
  .extend({
    limit: documentListLimit,
    q: searchText.optional().describe("Every word (3+ characters) must match part of the transfer number"),
    since: dateOnly
      .optional()
      .describe("Created on or after this day (UTC), plus every older one still open (pending, approved, in transit): a list's usual window"),
    status: stockTransferStatus.optional(),
    warehouseId: intId.optional().describe("Only transfers from or to this warehouse"),
  })
  .refine(...onlySearchesAbove100)

export const stockTransferItemInput = z.object({
  productId,
  quantity: z.number().int().min(1).max(1_000_000),
  invoiceId: z
    .number()
    .int()
    .positive()
    .max(2147483647)
    .nullable()
    .default(null)
    .describe("Moves this finalized invoice's committed stock (its delivery note not yet issued) instead of available stock"),
})

const stockTransferFields = z.object({
  fromWarehouseId: pickedWarehouseId,
  toWarehouseId: pickedWarehouseId,
  remarks: z.string().trim().min(1).max(2000).nullable(),
  items: z
    .array(stockTransferItemInput)
    .min(1, "Add at least one product")
    .max(200)
    .refine(
      (items) => new Set(items.map((item) => `${item.productId}|${item.invoiceId ?? ""}`)).size === items.length,
      "Each product can be on one line only (or one per invoice)",
    )
    .describe("In display order. On update, replaces every line"),
})

export const createStockTransferBody = stockTransferFields
  .extend({ remarks: stockTransferFields.shape.remarks.default(null) })
  .refine((body) => body.fromWarehouseId !== body.toWarehouseId, { message: "Pick two different warehouses", path: ["toWarehouseId"] })

// Pending and rejected only. From the fields without defaults (see the pitfall in AGENTS.md).
export const updateStockTransferBody = stockTransferFields.partial()

export const cancelStockTransferBody = z.object({ reason: z.string().trim().min(1, "Give a reason").max(500) })

/** One line of a shipment or receipt: how many now, and for a serial product the serial of each unit. */
const batchItemInput = z.object({
  stockTransferItemId: z.number().int().positive().max(2147483647),
  quantity: z.number().int().min(1).max(1_000_000),
  serialNumbers: z
    .array(serialNumberText)
    .max(1000)
    .default([])
    .describe("Serial-tracked products: one serial (or accessory serial) per unit, as many as quantity"),
})

const batchBody = z.object({
  remarks: z.string().trim().min(1).max(2000).nullable().default(null),
  items: z
    .array(batchItemInput)
    .min(1, "Send at least one line")
    .max(200)
    .refine((items) => new Set(items.map((item) => item.stockTransferItemId)).size === items.length, "Each line once"),
})

export const createShipmentBody = batchBody
export const createReceiptBody = batchBody

export type ListStockTransfersQuery = z.infer<typeof listStockTransfersQuery>
export type StockTransferItemInput = z.infer<typeof stockTransferItemInput>
export type CreateStockTransferBody = z.infer<typeof createStockTransferBody>
export type UpdateStockTransferBody = z.infer<typeof updateStockTransferBody>
export type BatchBody = z.infer<typeof batchBody>
