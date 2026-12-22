import { AppError } from "#http/errors.js"

/** New units are added or registered only for a serial-tracked product (any product's units can be removed). */
export class TrackingMismatchError extends AppError {
  constructor(sku: string) {
    super(409, "TRACKING_MISMATCH", `${sku} is counted by quantity: add stock to it with a quantity`)
  }
}

export class ProductDeletedError extends AppError {
  constructor(sku: string) {
    super(409, "PRODUCT_DELETED", `${sku} is deleted, so its stock can't be changed`)
  }
}

/** A product still holding stock can't be deleted: its stock is adjusted out first, so no stock hides behind a deleted product. */
export class ProductHasStockError extends AppError {
  constructor(sku: string, onHand: number, inTransit: number) {
    super(
      409,
      "PRODUCT_HAS_STOCK",
      `${sku} still has ${onHand} on hand${inTransit > 0 ? ` and ${inTransit} in transit` : ""}: adjust its stock to 0 before deleting it`,
      { onHand, inTransit },
    )
  }
}

/** Only a pending adjustment can be approved, rejected or cancelled: a decided one has already done what it does. */
export class StockAdjustmentNotPendingError extends AppError {
  constructor(id: number, status: string) {
    super(409, "STOCK_ADJUSTMENT_NOT_PENDING", `Stock adjustment ${id} is ${status}, not waiting for approval`, { status })
  }
}

export class NotAdjustmentRequesterError extends AppError {
  constructor(id: number) {
    super(403, "NOT_ADJUSTMENT_REQUESTER", `Only the one who asked for stock adjustment ${id} can cancel it`)
  }
}
