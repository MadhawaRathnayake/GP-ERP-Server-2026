// How a quotation's or invoice's amounts are calculated (calculation version 2).
//
// The rules, why they were chosen and how they changed: docs/decisions/document-amounts.md. In short: every line's
// discount comes off before VAT; VAT is worked out per line at that line's rate but never rounded on its own; the
// document's VAT is the exact sum rounded once, half up; then that VAT is shared out to the lines so they add up.
//
// This file is copied, character for character, into the client (GP-ERP-Client/src/pages/MoneyDocuments/documentAmounts.ts), which
// uses it to preview the figures the server will save. Change both together, with the worked examples in
// documentAmounts.cases.json, or the checks in both repos fail. No imports, so it runs the same anywhere.
//
// Units, so nothing is ever a floating-point number:
//   money     whole cents        1,250.50 → 125050n
//   rates     hundredths of a %  18%      → 1800n     (a VAT rate, or a percentage discount)
//   quantity  whole units

export const CALCULATION_VERSION = 2

export type DiscountType = "none" | "percentage" | "fixed"

/** flat: every line at the company's rate. perProduct: a product's own rate when it has one, else the company's. */
export type VatMethod = "flat" | "perProduct"

export interface LineInput {
  quantity: bigint
  /** Cents: the special price when one was given, else the product's price. */
  unitPrice: bigint
  discountType: DiscountType
  /** Percentage: hundredths of a %. Fixed: cents, for the whole line (not per unit). None: ignored. */
  discountValue: bigint
  /** Hundredths of a %. 0 is a real rate (exempt). */
  vatRate: bigint
}

export interface LineAmounts {
  subtotal: bigint
  discount: bigint
  taxable: bigint
  vat: bigint
  total: bigint
}

export interface DocumentAmounts<Line extends LineInput = LineInput> {
  /** Each line as it was given, with its figures added. */
  lines: (Line & LineAmounts)[]
  subtotal: bigint
  discount: bigint
  taxable: bigint
  vat: bigint
  grandTotal: bigint
}

export type AmountProblem = "notWholeUnits" | "negative" | "percentageOver100" | "discountMoreThanSubtotal"

/** What a refused line's problem means, in words a user understands. */
export const amountProblemMessages: Record<AmountProblem, string> = {
  notWholeUnits: "the quantity must be at least 1",
  negative: "prices, discounts and VAT rates can't be negative",
  percentageOver100: "a percentage discount can't be more than 100%",
  discountMoreThanSubtotal: "the discount is more than the line's subtotal",
}

/** A line that can't be calculated. lineNo counts from 1. */
export class AmountError extends Error {
  readonly lineNo: number
  readonly problem: AmountProblem

  constructor(lineNo: number, problem: AmountProblem) {
    super(`Line ${lineNo}: ${amountProblemMessages[problem]}`)
    this.lineNo = lineNo
    this.problem = problem
  }
}

const HUNDRED_PERCENT = 10000n // 100% in hundredths of a %

/** value ÷ divisor, rounded half up. Both are never negative here. */
export function roundHalfUp(value: bigint, divisor: bigint): bigint {
  return (value * 2n + divisor) / (2n * divisor)
}

// ── Which VAT rate a line uses ─────────────────────────────────────────────────────────────────────────────────────

/** The line's VAT rate: the company's, or with perProduct the product's own when it has one. 0 is a real rate. */
export function lineVatRate(method: VatMethod, companyRate: bigint, productRate: bigint | null): bigint {
  if (method === "perProduct" && productRate !== null) return productRate
  return companyRate
}

// ── One line ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** quantity × unit price */
export function lineSubtotal(line: LineInput): bigint {
  return line.quantity * line.unitPrice
}

/** Percentage: subtotal × % ÷ 100, half up to the cent. Fixed: the amount, once for the whole line. */
export function lineDiscount(line: LineInput, subtotal: bigint): bigint {
  if (line.discountType === "percentage") return roundHalfUp(subtotal * line.discountValue, HUNDRED_PERCENT)
  if (line.discountType === "fixed") return line.discountValue
  return 0n
}

/** The line's VAT before any rounding, in ten-thousandths of a cent: taxable × rate. */
export function exactLineVat(taxable: bigint, vatRate: bigint): bigint {
  return taxable * vatRate
}

// ── The document ────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Shares the document's VAT out to its lines so they add up to it exactly: each line's exact VAT rounded down, then
 * one more cent to each of the lines with the largest remainder (ties: the earlier line) until the cents run out.
 */
export function shareVat<Line extends { exactVat: bigint }>(lines: Line[], vat: bigint): (Line & { vat: bigint })[] {
  const roundedDown = (line: Line) => line.exactVat / HUNDRED_PERCENT
  const centsLeft = vat - lines.reduce((sum, line) => sum + roundedDown(line), 0n)
  // Can't happen: rounding the exact sum adds at most one cent per line that had a remainder.
  if (centsLeft < 0n || centsLeft > BigInt(lines.length)) throw new Error(`shareVat: ${centsLeft} cents to share`)

  const largestRemainderFirst = lines
    .map((line, index) => ({
      index,
      remainder: line.exactVat % HUNDRED_PERCENT,
    }))
    .sort((a, b) => (a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1))
  const getsACent = new Set(largestRemainderFirst.slice(0, Number(centsLeft)).map((line) => line.index))

  return lines.map((line, index) => ({
    ...line,
    vat: roundedDown(line) + (getsACent.has(index) ? 1n : 0n),
  }))
}

/**
 * Every line's figures and the document's totals. Each line comes back as it was given (with anything else the caller
 * put on it), with its figures added. Throws AmountError for a line that can't be calculated.
 */
export function documentAmounts<Line extends LineInput>(inputs: Line[]): DocumentAmounts<Line> {
  inputs.forEach(checkLine)

  const lines = inputs.map((line, index) => {
    const subtotal = lineSubtotal(line)
    const discount = lineDiscount(line, subtotal)
    if (discount > subtotal) throw new AmountError(index + 1, "discountMoreThanSubtotal")
    const taxable = subtotal - discount
    return { line, subtotal, discount, taxable, exactVat: exactLineVat(taxable, line.vatRate) }
  })

  const sum = (pick: (line: (typeof lines)[number]) => bigint) => lines.reduce((total, line) => total + pick(line), 0n)
  const taxable = sum((line) => line.taxable)
  const vat = roundHalfUp(
    sum((line) => line.exactVat),
    HUNDRED_PERCENT,
  )

  return {
    lines: shareVat(lines, vat).map((line) => ({
      ...line.line,
      subtotal: line.subtotal,
      discount: line.discount,
      taxable: line.taxable,
      vat: line.vat,
      total: line.taxable + line.vat,
    })),
    subtotal: sum((line) => line.subtotal),
    discount: sum((line) => line.discount),
    taxable,
    vat,
    grandTotal: taxable + vat,
  }
}

function checkLine(line: LineInput, index: number) {
  const lineNo = index + 1
  if (line.quantity < 1n) throw new AmountError(lineNo, "notWholeUnits")
  if (line.unitPrice < 0n || line.discountValue < 0n || line.vatRate < 0n) throw new AmountError(lineNo, "negative")
  if (line.discountType === "percentage" && line.discountValue > HUNDRED_PERCENT) {
    throw new AmountError(lineNo, "percentageOver100")
  }
}

// ── Text in and out ─────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * "1250.5" → 125050n: a non-negative decimal as a whole number of hundredths (cents, or hundredths of a %).
 * null when it isn't one or has more than 2 decimals, so nothing is ever rounded on the way in.
 */
export function parseHundredths(text: string): bigint | null {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text.trim())
  const whole = match?.[1]
  if (whole === undefined) return null
  const fraction = (match?.[2] ?? "").padEnd(2, "0")
  return BigInt(whole) * 100n + BigInt(fraction)
}

/** 125050n → "1250.50". For storing and comparing; screens format money with their own formatter. */
export function formatHundredths(value: bigint): string {
  const sign = value < 0n ? "-" : ""
  const digits = (value < 0n ? -value : value).toString().padStart(3, "0")
  return `${sign}${digits.slice(0, -2)}.${digits.slice(-2)}`
}
