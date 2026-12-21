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

/**
 * A serial can only be given to stock that has none yet and isn't committed (stockWithoutSerial in serial-items.service.units.ts,
 * docs/plans/serial-numbers.md §C).
 */
export class NoStockWithoutSerialError extends AppError {
  constructor(sku: string, withoutSerial: number) {
    super(
      409,
      "NO_STOCK_WITHOUT_SERIAL",
      withoutSerial === 0
        ? `Every ${sku} in stock already has a serial number (or is committed), so no new one can be added`
        : `Only ${withoutSerial} ${sku} in stock have no serial number yet`,
      { withoutSerial },
    )
  }
}

/** Goods went without a unit beyond the stock that has no serial number: the rest must go by their serial numbers. */
export class SerialsNeededError extends AppError {
  constructor(sku: string, short: number) {
    super(
      409,
      "SERIALS_NEEDED",
      `The rest of ${sku}'s stock has serial numbers: ${short} more must go by their serial numbers (scan them, or remove them by serial)`,
      { sku, short },
    )
  }
}
