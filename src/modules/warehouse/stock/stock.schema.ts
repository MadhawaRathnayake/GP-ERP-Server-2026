import { z } from "zod"
import { bigintNumber } from "#http/fields.js"
import { pageQuery, pageResult } from "#http/pagination.js"

/** What is physically on the shelves of each warehouse holding some of the product, in warehouse id order. */
export const stockOnHand = z
  .array(
    z.object({
      warehouseId: z.number().int(),
      onHand: z.number().int(),
      reserved: z.number().int().describe("Of on hand, what is on stock transfers from here, not yet sent"),
    }),
  )
  .describe("On hand per warehouse, only the warehouses that hold some; names from GET /api/v1/warehouses")

/** One product's current stock: the same fields as on the product. */
export const stockLevel = z.object({
  id: z.string().describe("Product id"),
  stockAvailable: z.number().int().describe("Can still be sold: on hand in every warehouse − committed − reserved"),
  stockCommitted: z.number().int().describe("Sold on a finalized invoice, still on a shelf until its delivery note is issued"),
  stockInTransit: z.number().int().describe("Sent on a stock transfer, not yet received"),
  stockOnHand,
  stockVersion: bigintNumber.describe(
    "Goes up with every stock change of any product. Of two values for the same product, the higher stockVersion is newer",
  ),
})

export const stockLevels = z.array(stockLevel)

export type StockLevel = z.infer<typeof stockLevel>

export const stockProblems = z.array(
  z.object({
    productId: z.string(),
    sku: z.string(),
    problem: z.string().describe("What doesn't add up, in words"),
  }),
)

export const stockMovementKind = z.enum([
  "received",
  "committed",
  "released",
  "issued",
  "returned",
  "adjusted",
  "imported",
  "reserved",
  "unreserved",
  "reservedForInvoice",
  "unreservedForInvoice",
  "sent",
  "transferReceived",
  "receivedForInvoice",
  "unissued",
])

export const listStockMovementsQuery = pageQuery.extend({
  productId: z.string().regex(/^PROD\d{6,}$/, "Must be a product id like PROD000001"),
})

export type ListStockMovementsQuery = z.infer<typeof listStockMovementsQuery>

/** One change of a product's stock (docs/plans/warehouses.md §3: which figure each kind changes). */
export const stockMovement = z.object({
  id: z.number().int(),
  kind: stockMovementKind,
  warehouseId: z.number().int().nullable().describe("The warehouse whose figures changed; null when only committed and available changed"),
  quantity: z.number().int().describe("Signed change of the figure balanceAfter is about"),
  balanceAfter: z
    .number()
    .int()
    .describe("On hand in the warehouse when it changed, else available stock, else reserved in the warehouse"),
  reference: z.string().nullable().describe("The source document's number, or a stock adjustment's"),
  remarks: z.string().nullable(),
  invoiceId: z.number().int().nullable(),
  goodsReceivedNoteId: z.number().int().nullable(),
  stockTransferId: z.number().int().nullable(),
  creator: z.object({ id: z.string(), name: z.string() }).nullable(),
  createdAt: z.date(),
})

export const stockMovementPage = pageResult(stockMovement)
