import type { StockChange } from "#modules/warehouse/stock/stock.service.js"

// Pure GRN rules: no database.

export const EDITABLE_STATUSES = ["draft", "partiallyCompleted"] as const

/** Short −N or Excess +N of a line: any quantity may arrive. */
export function lineBalance(orderedQuantity: number, receivedQuantity: number) {
  return {
    shortQuantity: Math.max(0, orderedQuantity - receivedQuantity),
    excessQuantity: Math.max(0, receivedQuantity - orderedQuantity),
  }
}

/**
 * The stock an edit of a delivery already in stock moves: moved to another warehouse, everything comes out of the old
 * one and goes into the new one; otherwise only each product's difference comes out or goes in.
 */
export function stockToFollow(before: readonly StockChange[], after: readonly StockChange[], warehouseChanged: boolean) {
  if (warehouseChanged) return { takeBack: [...before], putIn: [...after] }
  const productIds = [...new Set([...before, ...after].map((change) => change.productId))]
  const quantityIn = (changes: readonly StockChange[], productId: string) =>
    changes.find((change) => change.productId === productId)?.quantity ?? 0
  const differences = productIds.map((productId) => ({ productId, difference: quantityIn(after, productId) - quantityIn(before, productId) }))
  return {
    takeBack: differences.filter((d) => d.difference < 0).map((d) => ({ productId: d.productId, quantity: -d.difference })),
    putIn: differences.filter((d) => d.difference > 0).map((d) => ({ productId: d.productId, quantity: d.difference })),
  }
}
