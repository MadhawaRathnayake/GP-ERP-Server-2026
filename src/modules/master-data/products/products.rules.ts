import type { StockAdjustmentChange } from "./products.schema.js"

/** How stock on hand in the warehouse changes: + adds, - takes; registering serials for counted stock changes nothing. */
export function stockChangeOf({ quantity, add, remove }: StockAdjustmentChange) {
  if (quantity !== undefined) return quantity
  if (add) return add.length
  if (remove) return -remove.length
  return 0
}
