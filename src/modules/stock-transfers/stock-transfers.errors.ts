import type { StockTransferStatus } from "#generated/prisma/client.js"
import { AppError } from "#http/errors.js"

/** Editing is for pending and rejected transfers only. */
export class StockTransferNotEditableError extends AppError {
  constructor(number: string, status: StockTransferStatus) {
    super(409, "STOCK_TRANSFER_NOT_EDITABLE", `${number} is ${status}, so it can't be edited`)
  }
}

/** Approving and rejecting are for pending transfers only. */
export class StockTransferNotPendingError extends AppError {
  constructor(number: string, status: StockTransferStatus) {
    super(409, "STOCK_TRANSFER_NOT_PENDING", `${number} is ${status}, not pending`)
  }
}

/** Cancelling is only before anything has been sent: stock in transit can only be received. */
export class StockTransferNotCancellableError extends AppError {
  constructor(number: string, status: StockTransferStatus) {
    super(409, "STOCK_TRANSFER_NOT_CANCELLABLE", `${number} is ${status}, so it can't be cancelled`)
  }
}

/** A shipment needs an approved transfer (or one already in transit), a receipt goods in transit. */
export class StockTransferStatusError extends AppError {
  constructor(message: string) {
    super(409, "STOCK_TRANSFER_STATUS", message)
  }
}

/** A line's quantity doesn't fit: more than is left to send or receive, or than an invoice has committed. */
export class StockTransferQuantityError extends AppError {
  constructor(message: string) {
    super(409, "STOCK_TRANSFER_QUANTITY", message)
  }
}

/** A line names an invoice whose stock can't be moved (not finalized, already issued, or not that product). */
export class StockTransferInvoiceError extends AppError {
  constructor(message: string) {
    super(409, "STOCK_TRANSFER_INVOICE", message)
  }
}

/** The serial numbers sent or received don't match the units the line can take. */
export class StockTransferSerialsError extends AppError {
  constructor(message: string, serialNumbers: string[] = []) {
    super(409, "STOCK_TRANSFER_SERIALS", message, { serialNumbers })
  }
}

/** An invoice whose stock is on a transfer can't be issued until it has been received. */
export class InvoiceStockOnTransferError extends AppError {
  constructor(transfers: { stockTransferNumber: string; quantity: number }[]) {
    const list = transfers.map(({ stockTransferNumber, quantity }) => `${quantity} on ${stockTransferNumber}`).join(", ")
    super(409, "INVOICE_STOCK_ON_TRANSFER", `Some of this invoice's goods are on a stock transfer (${list}): receive them first`, {
      transfers,
    })
  }
}
