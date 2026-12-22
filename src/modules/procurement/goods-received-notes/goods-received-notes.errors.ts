import { AppError } from "#http/errors.js"

/** A GRN is made from an approved purchase order (local IR) or an approved international IR that has no GRN yet. */
export class GoodsReceivedNoteSourceError extends AppError {
  constructor(message: string) {
    super(409, "GOODS_RECEIVED_NOTE_SOURCE", message)
  }
}

/** The GRN's status doesn't allow the action (e.g. editing a completed GRN, cancelling one with goods in stock). */
export class GoodsReceivedNoteStatusError extends AppError {
  constructor(message: string) {
    super(409, "GOODS_RECEIVED_NOTE_STATUS", message)
  }
}

/** A quantity rule: an excess without a reason, completing with goods short, nothing to put in stock. */
export class GoodsReceivedNoteQuantityError extends AppError {
  constructor(message: string) {
    super(409, "GOODS_RECEIVED_NOTE_QUANTITY", message)
  }
}

/** An edit would take back or move goods that are no longer free: sold, committed, reserved or moved. */
export class GoodsReceivedNoteStockError extends AppError {
  constructor(message: string) {
    super(409, "GOODS_RECEIVED_NOTE_STOCK", message)
  }
}

/** Serials for a line that isn't serial-tracked, or more than the line still misses. */
export class GoodsReceivedNoteSerialsError extends AppError {
  constructor(message: string) {
    super(409, "GOODS_RECEIVED_NOTE_SERIALS", message)
  }
}
