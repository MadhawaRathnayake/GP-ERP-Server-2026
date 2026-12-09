import type { InvoiceStatus, Prisma, WarrantyChoice } from "#generated/prisma/client.js"
import { addMonths } from "#modules/invoices/invoices.rules.js"
import { quotationTotals, serviceTotals, type LineAmounts } from "#modules/quotations/quotations.amounts.js"

// The rules of a warranty claim's invoice (docs/plans/after-sales.md D5, D6, D24, D26), each in one place so the
// technical team's review (step 16) can change it cheaply. Plain functions with no database access, so
// warranty-invoices.rules.test.ts can check them directly.

/**
 * Its totals: the replacement lines (0.00 each, so they add nothing but are summed as sales lines are) plus the fee,
 * when there is one, with VAT as a service charge (`serviceTotals`; rate 0 when no VAT is added). No new rounding.
 */
export function warrantyInvoiceTotals(lines: LineAmounts[], fee: Prisma.Decimal | null, taxRate: Prisma.Decimal) {
  const parts = quotationTotals(lines)
  if (fee === null) return parts
  const charge = serviceTotals(fee, taxRate)
  return {
    subtotal: parts.subtotal.add(charge.subtotal),
    discountTotal: parts.discountTotal.add(charge.discountTotal),
    taxTotal: parts.taxTotal.add(charge.taxTotal),
    grandTotal: parts.grandTotal.add(charge.grandTotal),
  }
}

/** The warranty asked for a replacement line (D24). */
export interface WarrantyInput {
  choice: WarrantyChoice
  months?: number // other only
  reason?: string | null // other and none
}

/** What a line's warranty is measured against. */
export interface WarrantyFacts {
  productMonths: number // the replacement product's warranty
  faultyEndsAt: Date | null // when the faulty unit's warranty ends; null when the system doesn't know
  day: Date // today, in the company's timezone
}

/**
 * The line's warranty columns for the choice, or why it can't be had (D24): the rest needs a faulty unit's warranty
 * that hasn't ended, a full one a product with a warranty; other and none need a reason.
 */
export function lineWarranty(
  input: WarrantyInput,
  facts: WarrantyFacts,
): { warrantyChoice: WarrantyChoice; warrantyMonths: number; warrantyReason: string | null } | { problem: string } {
  const reason = input.reason?.trim() || null
  switch (input.choice) {
    case "rest":
      if (facts.faultyEndsAt === null) return { problem: "The faulty unit's warranty isn't known (no Gunda Power sale with a warranty): pick another" }
      if (facts.faultyEndsAt < facts.day) return { problem: `The faulty unit's warranty ended on ${isoDay(facts.faultyEndsAt)}: pick another` }
      return { warrantyChoice: "rest", warrantyMonths: 0, warrantyReason: null }
    case "full":
      if (facts.productMonths <= 0) return { problem: "The replacement product has no warranty of its own: pick another" }
      return { warrantyChoice: "full", warrantyMonths: facts.productMonths, warrantyReason: null }
    case "other":
      if (!input.months || input.months <= 0) return { problem: "Type the number of months" }
      if (!reason) return { problem: "Say why it gets another period" }
      return { warrantyChoice: "other", warrantyMonths: input.months, warrantyReason: reason }
    case "none":
      if (!reason) return { problem: "Say why it gets no warranty" }
      return { warrantyChoice: "none", warrantyMonths: 0, warrantyReason: reason }
  }
}

/** When a line's warranty ends once finalized on `day`: the rest ends with the faulty unit's; none has no end. */
export function warrantyEnd(line: { warrantyChoice: WarrantyChoice; warrantyMonths: number }, faultyEndsAt: Date | null, day: Date) {
  if (line.warrantyChoice === "rest") return faultyEndsAt
  return line.warrantyMonths > 0 ? addMonths(day, line.warrantyMonths) : null
}

/** Not cancelled and not finalized: a claim has at most one invoice that isn't cancelled (Invoice_warrantyClaimId_live_key). */
export const OPEN_STATUSES = ["draft", "paymentConfirmed", "creditConfirmed"] as const satisfies readonly InvoiceStatus[]
export const LIVE_STATUSES = [...OPEN_STATUSES, "finalized"] as const satisfies readonly InvoiceStatus[]

/** Which status each action needs: draft → confirmed (payment or credit) → finalized; undo goes back to draft. */
export const ALLOWED_FROM = {
  edit: ["draft"],
  confirm: ["draft"],
  undoConfirmation: ["paymentConfirmed", "creditConfirmed"],
  cancel: LIVE_STATUSES,
} as const satisfies Record<string, readonly InvoiceStatus[]>

/**
 * Whether saving changes the fee, a guard (WARRANTY_INVOICES.CHANGE_FEE, D27): a fee other than `keptFee` (the
 * invoice's, else the claim's; so also removing or adding one), or, on a fee, VAT added or not other than `keptVat`.
 * `undefined` means not sent.
 */
export function changesFee(fee: Prisma.Decimal | null | undefined, keptFee: Prisma.Decimal | null, addVat: boolean | undefined, keptVat: boolean) {
  const after = fee === undefined ? keptFee : fee
  const sameFee = after === null || keptFee === null ? after === keptFee : after.equals(keptFee)
  if (!sameFee) return true
  return after !== null && addVat !== undefined && addVat !== keptVat
}

/**
 * Whether it may be finalized from `status`: one with nothing to pay (0.00) straight from its draft, one with a fee
 * once its payment or credit is confirmed (D26, owner 2026-12-09).
 */
export function canFinalize(status: InvoiceStatus, grandTotal: Prisma.Decimal) {
  return grandTotal.isZero() ? status === "draft" : status === "paymentConfirmed" || status === "creditConfirmed"
}

const isoDay = (day: Date) => day.toISOString().slice(0, 10)
