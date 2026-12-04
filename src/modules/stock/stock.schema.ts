import { z } from "zod"
import { bigintNumber } from "#http/fields.js"

/** One product's current stock: the same fields as on the product. */
export const stockLevel = z.object({
  id: z.string().describe("Product id"),
  stockAvailable: z.number().int().describe("Can still be sold: on hand in every warehouse − committed"),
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
