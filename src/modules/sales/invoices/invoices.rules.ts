import type { InvoicePaymentMethod, InvoiceStatus, SalesDocumentType } from "#generated/prisma/client.js"
import { BadRequestError } from "#http/errors.js"

// Plain rules with no database access, so invoices.rules.test.ts can check them directly. Also used by repair and
// warranty claims' invoices.

/** Why the payment fields don't fit, as { field: message }. A warranty claim's invoice may have no payment method. */
export function paymentProblems(type: SalesDocumentType, method: InvoicePaymentMethod | null, details: string | null) {
  const problems: Record<string, string> = {}
  if (!method && type !== "warranty") problems.paymentMethod = "Choose the payment method"
  if (details && method !== "cheque" && method !== "bankTransfer") {
    problems.paymentDetails = "Only for a cheque or a bank transfer"
  }
  return problems
}

/** 400 with every payment problem, each under its field. */
export function assertPayment(type: SalesDocumentType, method: InvoicePaymentMethod | null, details: string | null) {
  const problems = paymentProblems(type, method, details)
  if (Object.keys(problems).length > 0) throw new BadRequestError(Object.values(problems).join(". "), { fields: problems })
}

/** Until finalized, an invoice can be edited and scanned (docs/decisions/document-lifecycles.md rule 9). */
export const editableStatuses: InvoiceStatus[] = ["draft", "prepared"]

export const cancelledInvoiceStatuses: InvoiceStatus[] = ["cancelled", "cancelledAfterPrepared", "cancelledAfterFinalized"]

/** The status a cancelled invoice gets: it says the stage it was cancelled at. */
export function cancelledStatusOf(status: InvoiceStatus): InvoiceStatus {
  if (status === "finalized") return "cancelledAfterFinalized"
  if (status === "prepared") return "cancelledAfterPrepared"
  return "cancelled"
}

export interface StockNeed {
  productId: string
  quantity: number
}

export interface StockLevel {
  id: string
  sku: string
  stockAvailable: number
}

/**
 * The quantity of each product the lines need, added up (a product may be on more than one line), in product id
 * order, so stock rows are always locked in the same order.
 */
export function quantitiesByProduct(lines: readonly StockNeed[]): StockNeed[] {
  const totals = new Map<string, number>()
  for (const { productId, quantity } of lines) totals.set(productId, (totals.get(productId) ?? 0) + quantity)
  return [...totals].sort(([a], [b]) => a.localeCompare(b)).map(([productId, quantity]) => ({ productId, quantity }))
}

/** Whether two sets of lines need the same goods: what the item preparer prepared is products and quantities. */
export function sameGoods(a: readonly StockNeed[], b: readonly StockNeed[]) {
  const before = quantitiesByProduct(a)
  const after = quantitiesByProduct(b)
  return before.length === after.length && before.every((need, i) => need.productId === after[i]?.productId && need.quantity === after[i]?.quantity)
}

/** The products that don't have enough available. Empty when every line can be met. */
export function stockShortages(needs: readonly StockNeed[], levels: readonly StockLevel[]) {
  const byId = new Map(levels.map((level) => [level.id, level]))
  return needs.flatMap(({ productId, quantity }) => {
    const level = byId.get(productId)
    const available = level?.stockAvailable ?? 0
    return quantity > available ? [{ productId, sku: level?.sku ?? productId, needed: quantity, available }] : []
  })
}

/** The date `months` later; a day the month doesn't have becomes its last (31 Jan + 1 month → 28/29 Feb). */
export function addMonths(day: Date, months: number) {
  const target = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + months, 1))
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate()
  target.setUTCDate(Math.min(day.getUTCDate(), lastDay))
  return target
}
