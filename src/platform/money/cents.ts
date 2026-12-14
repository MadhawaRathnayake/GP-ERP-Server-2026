import { Prisma } from "#generated/prisma/client.js"
import { logger } from "#core/logger.js"
import { AppError, BadRequestError } from "#http/errors.js"
import { AmountError, documentAmounts, formatHundredths, parseHundredths, type LineInput } from "./documentAmounts.js"

// The server's bridge to documentAmounts.ts, which knows nothing of the database or HTTP: the database's Decimal
// columns ↔ its whole hundredths (cents, or hundredths of a % for rates), and its refusals → a 400. Nothing is rounded
// here: a value with more than 2 decimals is refused, not cut.

/** Decimal → hundredths: 1250.5 → 125050n, 18 → 1800n. */
export function toHundredths(value: Prisma.Decimal): bigint {
  const hundredths = value.decimalPlaces() <= 2 ? parseHundredths(value.toFixed(2)) : null
  if (hundredths === null) throw new Error(`Not an amount with up to 2 decimals: ${value.toString()}`)
  return hundredths
}

/** Hundredths → Decimal: 125050n → 1250.50. */
export function fromHundredths(value: bigint): Prisma.Decimal {
  return new Prisma.Decimal(formatHundredths(value))
}

/** documentAmounts, with a line it refuses turned into a 400 that names the line and the problem. */
export function calculateAmounts<Line extends LineInput>(lines: Line[]) {
  try {
    return documentAmounts(lines)
  } catch (error) {
    if (error instanceof AmountError) throw new BadRequestError(error.message)
    throw error
  }
}

/** A line's saved figures, as a document's service builds them for the database. */
interface BuiltLine {
  lineNo: number
  productId: string
  taxRate: Prisma.Decimal
  subtotal: Prisma.Decimal
  discountAmount: Prisma.Decimal
  taxAmount: Prisma.Decimal
  lineTotal: Prisma.Decimal
}

interface BuiltTotals {
  subtotal: Prisma.Decimal
  discountTotal: Prisma.Decimal
  taxTotal: Prisma.Decimal
  grandTotal: Prisma.Decimal
}

/**
 * The form showed a grand total that isn't the server's (docs/plans/document-amounts.md D9): nothing is saved. The
 * details carry the server's figures, so the form can show them and save with them in one click.
 */
export class TotalsChangedError extends AppError {
  constructor(lines: BuiltLine[], totals: BuiltTotals) {
    const amount = (value: Prisma.Decimal) => value.toNumber()
    super(409, "TOTALS_CHANGED", "The figures changed since the form was opened: a product's price or VAT rate", {
      lines: lines.map((line) => ({
        lineNo: line.lineNo,
        productId: line.productId,
        taxRate: amount(line.taxRate),
        subtotal: amount(line.subtotal),
        discountAmount: amount(line.discountAmount),
        taxAmount: amount(line.taxAmount),
        lineTotal: amount(line.lineTotal),
      })),
      subtotal: amount(totals.subtotal),
      discountTotal: amount(totals.discountTotal),
      taxTotal: amount(totals.taxTotal),
      grandTotal: amount(totals.grandTotal),
    })
  }
}

/**
 * Refuses (TotalsChangedError) when the form sent the grand total it showed and the server's differs, to the cent.
 * No tolerance: both sides calculate with the same code, so a difference is a real change or a bug. Each one is logged
 * with both totals, so a bug shows up as differences while no price or rate changed.
 */
export function checkExpectedTotal(
  document: string,
  expected: Prisma.Decimal | undefined,
  built: { lines: BuiltLine[]; totals: BuiltTotals },
) {
  if (expected === undefined || expected.equals(built.totals.grandTotal)) return
  logger.warn(
    { document, expected: expected.toFixed(2), server: built.totals.grandTotal.toFixed(2) },
    "grand total differs from the one the form showed",
  )
  throw new TotalsChangedError(built.lines, built.totals)
}
