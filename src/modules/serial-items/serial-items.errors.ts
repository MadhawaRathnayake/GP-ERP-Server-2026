import { AppError } from "#http/errors.js"

/** Serial numbers that are already a unit or an accessory, or repeated in the same list (ignoring case). */
export class SerialNumbersTakenError extends AppError {
  constructor(serialNumbers: string[]) {
    super(409, "SERIAL_NUMBERS_TAKEN", `Already used: ${serialNumbers.join(", ")}`, { serialNumbers })
  }
}

/** Units that aren't in stock, or aren't of the product they were picked for. */
export class SerialItemsNotAvailableError extends AppError {
  constructor(serialNumbers: string[]) {
    super(409, "SERIAL_ITEMS_NOT_AVAILABLE", `Not in stock for this product: ${serialNumbers.join(", ")}`, { serialNumbers })
  }
}

/** Units scanned on a draft invoice: they're kept for it until it is finalized, cancelled or they're taken off it. */
export class SerialItemsPickedError extends AppError {
  constructor(picks: { serialNumber: string; invoice: string }[]) {
    const list = picks.map(({ serialNumber, invoice }) => `${serialNumber} (on ${invoice})`).join(", ")
    super(409, "SERIAL_ITEMS_PICKED", `Scanned on an invoice, take them off it first: ${list}`, { picks })
  }
}

/** Units scanned as spare parts on a repair are held for it (docs/plans/after-sales.md D21). */
export class SerialItemsHeldForRepairError extends AppError {
  constructor(holds: { serialNumber: string; repair: string }[]) {
    const list = holds.map(({ serialNumber, repair }) => `${serialNumber} (for ${repair})`).join(", ")
    super(409, "SERIAL_ITEMS_HELD_FOR_REPAIR", `Held for a repair, take them off it first: ${list}`, { holds })
  }
}
