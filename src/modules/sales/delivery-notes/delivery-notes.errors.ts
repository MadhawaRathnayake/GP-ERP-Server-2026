import { AppError } from "#http/errors.js"

/** The verifier and the issuer can only be set on a draft note. */
export class DeliveryNoteNotDraftError extends AppError {
  constructor(id: number) {
    super(409, "DELIVERY_NOTE_NOT_DRAFT", `Delivery note ${id} isn't a draft, so its verifier and issuer can't change`)
  }
}

export class ItemVerifierRequiredError extends AppError {
  constructor(id: number) {
    super(409, "ITEM_VERIFIER_REQUIRED", `Delivery note ${id} needs an item verifier before the item issuer`)
  }
}

/** Verified before the warehouse was asked (step 5c of docs/plans/warehouses.md): the verifier sets it first. */
export class DeliveryNoteWarehouseRequiredError extends AppError {
  constructor(id: number) {
    super(409, "DELIVERY_NOTE_WAREHOUSE_REQUIRED", `Delivery note ${id} has no warehouse yet: verify it again and pick where the goods are`)
  }
}

/** Rule 6 of docs/decisions/document-lifecycles.md: a note that moved goods is corrected by a return, never cancelled. */
export class DeliveryNoteMovedGoodsError extends AppError {
  constructor(deliveryNoteNumber: string) {
    super(409, "DELIVERY_NOTE_MOVED_GOODS", `Delivery note ${deliveryNoteNumber} is issued: its goods have left the warehouse, so it can't be cancelled`)
  }
}

export class DeliveryNoteCancelledError extends AppError {
  constructor(deliveryNoteNumber: string) {
    super(409, "DELIVERY_NOTE_CANCELLED", `Delivery note ${deliveryNoteNumber} is already cancelled`)
  }
}

/** A warranty claim's note goes with its claim: the warranty invoice is cancelled instead. */
export class WarrantyDeliveryNoteError extends AppError {
  constructor(deliveryNoteNumber: string) {
    super(409, "WARRANTY_DELIVERY_NOTE", `Delivery note ${deliveryNoteNumber} belongs to a warranty claim: cancel its warranty invoice instead`)
  }
}

/** The dispatch details and Confirm Delivered are for an issued note only, as in the old system. */
export class DeliveryNoteNotIssuedError extends AppError {
  constructor(id: number, status: string) {
    super(409, "DELIVERY_NOTE_NOT_ISSUED", `Delivery note ${id} is ${status}: only an issued note can be dispatched or confirmed delivered`)
  }
}

/** Only where the note's warehouse says so (Warehouse.separateVerifierAndIssuer, Admin → Warehouses). */
export class SameVerifierAndIssuerError extends AppError {
  constructor(warehouseName: string) {
    super(409, "SAME_VERIFIER_AND_ISSUER", `In ${warehouseName}, the item issuer can't be the same user as the item verifier`)
  }
}
