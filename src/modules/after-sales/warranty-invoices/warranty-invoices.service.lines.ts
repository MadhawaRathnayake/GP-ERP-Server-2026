import { Prisma, type TrackingType } from "#generated/prisma/client.js"
import { BadRequestError } from "#http/errors.js"
import { lineAmounts } from "#money/lineAmounts.js"
import { InsufficientStockError } from "#modules/sales/invoices/invoices.errors.js"
import { quantitiesByProduct, stockShortages } from "#modules/sales/invoices/invoices.rules.js"
import { faultyWarrantyEnd, type Claim, type Tx } from "./warranty-invoices.service.claims.js"
import { lineWarranty, warrantyInvoiceTotals } from "./warranty-invoices.rules.js"
import type { ReplacementLineInput } from "./warranty-invoices.schema.js"

/**
 * One line per replacement product: 0.00, no discount, the product's title, cost and tracking type (kept for a product
 * already on the draft, `trackingTypesBefore`), the VAT rate, and the warranty chosen (lineWarranty; 400 with the reason
 * when it can't be had). A serial-tracked product is on one line, so the units it needs are that line's quantity.
 * Refused (409) when a product hasn't enough available.
 */
export async function buildLines(
  tx: Tx,
  lines: readonly ReplacementLineInput[],
  claim: Claim,
  vatRate: number,
  day: Date,
  trackingTypesBefore: ReadonlyMap<string, TrackingType> = new Map(),
) {
  const products = await tx.product.findMany({
    where: { id: { in: [...new Set(lines.map((line) => line.productId))] } },
    select: { id: true, sku: true, title: true, cost: true, warrantyMonths: true, trackingType: true, stockAvailable: true, isDeleted: true },
  })
  const byId = new Map(products.map((product) => [product.id, product]))
  const trackingTypeOf = (productId: string) => trackingTypesBefore.get(productId) ?? byId.get(productId)?.trackingType
  const serial = lines.filter((line) => trackingTypeOf(line.productId) === "serial").map((line) => line.productId)
  const twice = serial.find((productId, index) => serial.indexOf(productId) !== index)
  if (twice) throw new BadRequestError(`${byId.get(twice)!.sku} is tracked by serial number: put all of it on one line`)
  const shortages = stockShortages(quantitiesByProduct(lines), products)
  if (shortages.length > 0) throw new InsufficientStockError(shortages)

  const faultyEndsAt = await faultyWarrantyEnd(tx, claim)
  const taxRate = new Prisma.Decimal(vatRate)
  return lines.map((line, index) => {
    const lineNo = index + 1
    const product = byId.get(line.productId)
    if (!product || product.isDeleted) throw new BadRequestError(`Line ${lineNo}: product ${line.productId} doesn't exist or is deleted`)
    const warranty = lineWarranty(line.warranty, { productMonths: product.warrantyMonths, faultyEndsAt, day })
    if ("problem" in warranty) throw new BadRequestError(`Line ${lineNo} (${product.sku}): ${warranty.problem}`, { fields: { lines: warranty.problem } })
    const linePricing = { quantity: line.quantity, unitPrice: new Prisma.Decimal(0), discountType: "none" as const, discountValue: new Prisma.Decimal(0), taxRate }
    return {
      lineNo,
      productId: product.id,
      description: product.title,
      unitCost: product.cost,
      trackingType: trackingTypeOf(product.id)!,
      ...warranty,
      ...linePricing,
      ...lineAmounts(linePricing),
    }
  })
}

/** A draft's lines as they are, for repricing its fee alone. */
export function currentLines(tx: Tx, invoiceId: number) {
  return tx.invoiceItem.findMany({
    where: { invoiceId, isDeleted: false },
    select: { productId: true, quantity: true, subtotal: true, discountAmount: true, taxAmount: true, lineTotal: true },
  })
}

/** The fee's columns and the invoice's totals (warrantyInvoiceTotals): VAT at the settings' rate, or 0 without VAT. */
export function feePricing(lines: Parameters<typeof warrantyInvoiceTotals>[0], fee: Prisma.Decimal | null, addVat: boolean, vatRate: number) {
  const taxRate = new Prisma.Decimal(addVat ? vatRate : 0)
  return { serviceCharge: fee, serviceTaxRate: fee === null ? null : taxRate, ...warrantyInvoiceTotals(lines, fee, taxRate) }
}
