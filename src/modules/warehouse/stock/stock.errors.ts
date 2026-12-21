import { AppError } from "#http/errors.js"

/** A stock figure a movement would take below zero, e.g. "on hand in Main". */
export interface StockShortfall {
  productId: string
  sku: string
  figure: string
  has: number
  needed: number
}

/** A movement would take a stock figure below zero: nothing is changed. */
export class NotEnoughStockError extends AppError {
  constructor(shortfalls: StockShortfall[]) {
    const list = shortfalls.map(({ sku, figure, has, needed }) => `${sku} (${has} ${figure}, ${needed} needed)`).join(", ")
    super(409, "NOT_ENOUGH_STOCK", `Not enough stock: ${list}`, { shortfalls })
  }
}
