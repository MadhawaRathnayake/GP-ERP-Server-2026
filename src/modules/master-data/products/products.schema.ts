import { z } from "zod"
import { money } from "#http/fields.js"
import { pageQuery, pageResult, searchText, syncResult } from "#http/pagination.js"
import { approvalList } from "#modules/admin/approvals/approvals.schema.js"
import { unitInput } from "#modules/warehouse/serial-items/serial-items.schema.js"
import { stockLevel } from "#modules/warehouse/stock/stock.schema.js"
import { pickedWarehouseId } from "#modules/warehouse/warehouses/warehouses.schema.js"
import { IMAGE_TYPES, type ImageType } from "./products.images.js"

const productId = z.string().regex(/^PROD\d{6,}$/, "Must be a product id like PROD000001")
const categoryId = z.string().regex(/^CAT\d{4,}$/, "Must be a category id like CAT0001")

export const productIdParams = z.object({ id: productId })

export const trackingType = z.enum(["quantity", "serial"]).describe("quantity = counted only; serial = every unit has a serial number")

export const product = z.object({
  id: z.string(),
  sku: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  categoryId: z.string(),
  manufacturer: z.string().nullable(),
  countryOfOrigin: z.string().nullable(),
  imageUrl: z.string().nullable(),
  documentUrl: z.string().nullable(),
  slug: z.string().nullable(),
  warrantyMonths: z.number().int(),
  price: money,
  cost: money,
  vatRate: money
    .nullable()
    .describe("The product's own VAT percent, used when the company's VAT method is perProduct; null = the company's rate, 0 = exempt"),
  // The stock figures (docs/plans/warehouses.md §3), as GET /api/v1/stock and the live stock event send them. They change
  // only through GRNs, invoices, delivery notes and POST /products/:id/stock-adjustments.
  stockAvailable: stockLevel.shape.stockAvailable,
  stockCommitted: stockLevel.shape.stockCommitted,
  stockInTransit: stockLevel.shape.stockInTransit,
  stockOnHand: stockLevel.shape.stockOnHand,
  stockVersion: stockLevel.shape.stockVersion,
  additionalInfo: z.string().nullable(),
  trackingType,
  createdBy: z.string().nullable(),
  createdAt: z.date(),
  modifiedBy: z.string().nullable(),
  modifiedAt: z.date().nullable(),
  isDeleted: z.boolean(),
})

export const productPage = pageResult(product)

// A row of the list every client keeps (GET /products/sync): what lists, pickers and forms show and search, nothing
// more. Never cost: the full record (GET /products/:id) has it, for users who open the product.
export const productRow = product.pick({
  id: true,
  sku: true,
  title: true,
  description: true,
  categoryId: true,
  manufacturer: true,
  countryOfOrigin: true,
  imageUrl: true,
  warrantyMonths: true,
  price: true,
  vatRate: true,
  stockAvailable: true,
  stockCommitted: true,
  stockInTransit: true,
  stockOnHand: true,
  stockVersion: true,
  trackingType: true,
  isDeleted: true,
})

export const productSync = syncResult(productRow)

export const productIdsQuery = z.object({
  ids: z
    .string()
    .regex(/^PROD\d{6,}(,PROD\d{6,})*$/, "Comma-separated product ids")
    .transform((text) => [...new Set(text.split(","))])
    .pipe(z.array(z.string()).max(100))
    .describe("Comma-separated product ids, at most 100"),
})

// GET /products/by-ids: the same rows as the sync, for the list the client keeps.
export const productList = z.array(productRow)

export const listProductsQuery = pageQuery.extend({
  sku: z.string().trim().min(1).optional().describe("Case-insensitive partial match on SKU"),
  categoryId: categoryId.optional(),
  includeDeleted: z.stringbool().default(false).describe("Include deleted products"),
})

const amount = money.refine((value) => value.gte(0), "Must be 0 or more")
// A percent with up to 2 decimals, as Product.vatRate (Decimal(5, 2), CHECK 0–100) holds it.
const vatPercent = money.refine(
  (value) => value.gte(0) && value.lte(100) && value.decimalPlaces() <= 2,
  "A percent from 0 to 100, with up to 2 decimals, e.g. 18 or 7.5",
)

// Changing price or cost also records a Price/CostMovement (products.service.ts). Stock isn't here: a new product starts
// at 0, and stock changes through documents and stock adjustments only.
const productFields = z.object({
  sku: z.string().trim().min(1).max(64),
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(5000).nullable(),
  categoryId,
  manufacturer: z.string().trim().min(1).max(200).nullable(),
  countryOfOrigin: z.string().trim().min(1).max(100).nullable(),
  imageUrl: z.url().nullable(),
  documentUrl: z.url().nullable(),
  slug: z.string().trim().min(1).max(200).nullable(),
  warrantyMonths: z.number().int().nonnegative(),
  price: amount,
  cost: amount,
  vatRate: vatPercent
    .nullable()
    .describe("The product's own VAT percent, used when the company's VAT method is perProduct; null = the company's rate, 0 = exempt"),
  additionalInfo: z.string().trim().min(1).max(5000).nullable(),
  trackingType,
})

export const createProductBody = productFields.extend({
  description: productFields.shape.description.default(null),
  manufacturer: productFields.shape.manufacturer.default(null),
  countryOfOrigin: productFields.shape.countryOfOrigin.default(null),
  imageUrl: productFields.shape.imageUrl.default(null),
  documentUrl: productFields.shape.documentUrl.default(null),
  slug: productFields.shape.slug.default(null),
  price: amount.prefault(0),
  cost: amount.prefault(0),
  vatRate: productFields.shape.vatRate.default(null),
  additionalInfo: productFields.shape.additionalInfo.default(null),
})

// From the fields without defaults: `createProductBody.partial()` would keep them, so a PATCH that only renames a
// product would reset its description and price. Never the SKU: it is the product's identity on every document and in
// Contentful, so it never changes after create (a `sku` sent here is dropped).
export const updateProductBody = productFields
  .omit({ sku: true })
  .extend({ isDeleted: z.boolean().describe("true = deleted: hidden from lists by default") })
  .partial()

// Stock added or removed by hand (PRODUCTS.ADJUST_STOCK), with exactly one of: `quantity` for any product; `add` /
// `remove` / `register` units of a serial-tracked one by their serials (docs/plans/serial-numbers.md §C). The change is
// kept as sent on a StockAdjustment, so an approval later applies exactly what was asked.
const stockAdjustmentChangeFields = z.object({
  quantity: z
    .number()
    .int()
    .refine((value) => value !== 0, "Must not be 0")
    .optional()
    .describe("Signed: + adds to stock on hand in the warehouse, - takes from it (not below 0, nor from stock that has serials)"),
  add: z.array(unitInput).min(1).max(500).optional().describe("Serial-tracked: new units with their serials; stock goes up by as many"),
  remove: z
    .array(z.number().int().positive())
    .min(1)
    .max(500)
    .optional()
    .describe("Any product: ids of its units in stock to take out; stock in the warehouse goes down by as many"),
  register: z
    .array(unitInput)
    .min(1)
    .max(500)
    .optional()
    .describe("Serial-tracked: serials for stock already counted without them; stock doesn't change"),
})

const hasExactlyOneChange = (change: z.infer<typeof stockAdjustmentChangeFields>) =>
  [change.quantity, change.add, change.remove, change.register].filter((value) => value !== undefined).length === 1

const exactlyOneChangeMessage = "Send exactly one of quantity, add, remove or register"

export const stockAdjustmentChange = stockAdjustmentChangeFields.refine(hasExactlyOneChange, exactlyOneChangeMessage)

export const stockAdjustmentBody = stockAdjustmentChangeFields
  .extend({
    warehouseId: pickedWarehouseId.describe("The warehouse whose stock changes"),
    reason: z.string().trim().min(1).max(500).describe("Why, e.g. a stock count; kept on the stock movement"),
  })
  .refine(hasExactlyOneChange, exactlyOneChangeMessage)

export const stockAdjustmentStatus = z
  .enum(["pending", "approved", "rejected", "cancelled"])
  .describe("pending: waiting for approval, stock unchanged; approved: stock changed; cancelled: taken back by who asked")

export const stockAdjustmentIdParams = z.object({ adjustmentId: z.coerce.number().int().positive() })

export const listStockAdjustmentsQuery = pageQuery.extend({
  status: stockAdjustmentStatus.optional().describe("Omit for every status, newest first"),
  productId: productId.optional(),
  q: searchText.optional().describe("Words of at least 3 characters, each found in the product's SKU or title, or the reason"),
})

export const stockAdjustment = z.object({
  id: z.number().int(),
  status: stockAdjustmentStatus,
  product: z.object({ id: z.string(), sku: z.string(), title: z.string() }),
  warehouseId: z.number().int(),
  reason: z.string(),
  stockChange: z.number().int().describe("How stock on hand changes in the warehouse: + adds, - takes; 0 for register"),
  change: stockAdjustmentChange.describe("What was asked, as sent"),
  createdAt: z.date(),
  creator: z.object({ id: z.string(), name: z.string() }).nullable().describe("who asked"),
})

export const stockAdjustmentPage = pageResult(stockAdjustment)

// Only the stock figures: someone who may adjust stock doesn't necessarily see cost or price.
export const adjustedProductStock = product.pick({
  id: true,
  stockAvailable: true,
  stockCommitted: true,
  stockInTransit: true,
  stockOnHand: true,
  stockVersion: true,
  modifiedBy: true,
})

export const stockAdjustmentResult = z.object({
  adjustment: stockAdjustment,
  approvals: approvalList,
  product: adjustedProductStock.describe("The product's stock as it is now: it changes only when the adjustment is approved"),
})

export const imageUploadBody = z.object({
  contentType: z.enum(Object.keys(IMAGE_TYPES) as [ImageType, ...ImageType[]]),
})

export const imageUpload = z.object({
  uploadUrl: z.url().describe("PUT the file here with the same Content-Type header; expires after expiresIn seconds"),
  publicUrl: z.url().describe("Save this as the product's imageUrl once the upload succeeds"),
  expiresIn: z.number().int(),
})

export type ListProductsQuery = z.infer<typeof listProductsQuery>
export type CreateProductBody = z.infer<typeof createProductBody>
export type UpdateProductBody = z.infer<typeof updateProductBody>
export type StockAdjustmentBody = z.infer<typeof stockAdjustmentBody>
export type StockAdjustmentChange = z.infer<typeof stockAdjustmentChange>
export type ListStockAdjustmentsQuery = z.infer<typeof listStockAdjustmentsQuery>
