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

/** Issuing takes the invoice's units out of one warehouse, so every one of them must be in it. */
export class UnitsNotInWarehouseError extends AppError {
  constructor(serialNumbers: string[], warehouse: string) {
    super(409, "UNITS_NOT_IN_WAREHOUSE", `Not in ${warehouse}: ${serialNumbers.join(", ")}`, { serialNumbers })
  }
}

/** Only where the note's warehouse says so (Warehouse.separateVerifierAndIssuer, Admin → Warehouses). */
export class SameVerifierAndIssuerError extends AppError {
  constructor(warehouseName: string) {
    super(409, "SAME_VERIFIER_AND_ISSUER", `In ${warehouseName}, the item issuer can't be the same user as the item verifier`)
  }
}
