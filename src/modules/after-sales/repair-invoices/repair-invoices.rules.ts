import type { InvoicePaymentMethod, InvoiceStatus, Prisma } from "#generated/prisma/client.js"
import { quotationTotals, serviceTotals, type LineAmounts } from "#money/lineAmounts.js"

// The rules of a repair invoice (docs/plans/after-sales.md D22), each in one place so the technical team's review
// (step 16) can change it cheaply. Plain functions with no database access, so repair-invoices.rules.test.ts can check
// them directly.

/**
 * A repair invoice's totals (D22, approved by the owner 2026-12-08): its part lines, each priced as a sales line
 * without a discount (`lineAmounts`), plus the service charge with VAT, as a service invoice prices it
 * (`serviceTotals`). No new rounding: each part is rounded as before, and the sums add up exactly.
 */
export function repairInvoiceTotals(lines: LineAmounts[], serviceCharge: Prisma.Decimal, taxRate: Prisma.Decimal) {
  const parts = quotationTotals(lines)
  const charge = serviceTotals(serviceCharge, taxRate)
  return {
    subtotal: parts.subtotal.add(charge.subtotal),
    discountTotal: parts.discountTotal.add(charge.discountTotal),
    taxTotal: parts.taxTotal.add(charge.taxTotal),
    grandTotal: parts.grandTotal.add(charge.grandTotal),
  }
}

/** A part's price on the invoice, as sent. */
export interface PartPrice {
  productId: string
  unitPrice: Prisma.Decimal
}

/**
 * The price of each of the repair's parts, in their order: the one sent, else the one it had (`current`, when editing),
 * else the product's. Refuses (as a message) a price for a product that isn't one of the parts.
 */
export function partPrices(
  parts: readonly { productId: string; price: Prisma.Decimal }[],
  sent: readonly PartPrice[],
  current: readonly PartPrice[] = [],
): { prices: Prisma.Decimal[] } | { problem: string } {
  const stranger = sent.find((price) => !parts.some((part) => part.productId === price.productId))
  if (stranger) return { problem: `Product ${stranger.productId} isn't one of the repair's spare parts` }
  const find = (list: readonly PartPrice[], productId: string) => list.find((price) => price.productId === productId)?.unitPrice
  return { prices: parts.map((part) => find(sent, part.productId) ?? find(current, part.productId) ?? part.price) }
}

/**
 * Whether saving changes the invoice's prices, a guard (REPAIR_INVOICES.CHANGE_PRICES, D27): a part priced other than it
 * would be without `sent` (its current price, else the product's), or a charge other than `keptCharge` (the invoice's,
 * else the repair's). Sending the prices it already has changes nothing.
 */
export function changesPrices(
  parts: readonly { productId: string; price: Prisma.Decimal }[],
  sent: readonly PartPrice[],
  current: readonly PartPrice[],
  charge: Prisma.Decimal | undefined,
  keptCharge: Prisma.Decimal,
) {
  if (charge !== undefined && !charge.equals(keptCharge)) return true
  const kept = partPrices(parts, [], current)
  const priced = partPrices(parts, sent, current)
  // A price for a product that isn't a part is refused by the caller (partPrices' problem), not here.
  if ("problem" in kept || "problem" in priced) return false
  return priced.prices.some((price, index) => !price.equals(kept.prices[index]!))
}

/** Not cancelled and not finalized: a repair has at most one invoice that isn't cancelled (Invoice_repairId_live_key). */
export const OPEN_STATUSES = ["draft", "paymentConfirmed", "creditConfirmed"] as const satisfies readonly InvoiceStatus[]
export const LIVE_STATUSES = [...OPEN_STATUSES, "finalized"] as const satisfies readonly InvoiceStatus[]

/** Which status each action needs: draft → confirmed (payment or credit) → finalized; undo goes back to draft. */
export const ALLOWED_FROM = {
  edit: ["draft"],
  confirm: ["draft"],
  undoConfirmation: ["paymentConfirmed", "creditConfirmed"],
  finalize: ["paymentConfirmed", "creditConfirmed"],
  cancel: LIVE_STATUSES,
} as const satisfies Record<string, readonly InvoiceStatus[]>

export const STATUS_WORDS: Record<InvoiceStatus, string> = {
  draft: "a draft",
  prepared: "prepared",
  paymentConfirmed: "payment confirmed",
  creditConfirmed: "credit confirmed",
  finalized: "finalized",
  cancelled: "cancelled",
  cancelledAfterPrepared: "cancelled",
  cancelledAfterFinalized: "cancelled",
}

/**
 * Why the payment method doesn't fit the confirmation, or null (also CHECK Invoice_confirmation_check): credit is
 * confirmed only on a Credit invoice, payment only on one paid another way.
 */
export function confirmationProblem(kind: "payment" | "credit", method: InvoicePaymentMethod | null): string | null {
  if (kind === "credit" && method !== "credit") return "Its payment method isn't Credit: change it to Credit (Edit) to confirm credit"
  if (kind === "payment" && method === "credit") return "Its payment method is Credit: confirm credit instead"
  return null
}
