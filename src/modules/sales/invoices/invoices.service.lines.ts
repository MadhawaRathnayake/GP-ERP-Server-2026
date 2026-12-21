import { Prisma, type TrackingType, type VatMethod } from "#generated/prisma/client.js"
import { BadRequestError } from "#http/errors.js"
import { calculateAmounts, fromHundredths, toHundredths } from "#money/cents.js"
import { CALCULATION_VERSION, lineVatRate } from "#money/documentAmounts.js"
import { roundMoney } from "#money/lineAmounts.js"
import type { QuotationItemInput } from "#modules/sales/quotations/quotations.schema.js"
import type { Settings } from "#modules/admin/settings/settings.service.js"

/**
 * How an invoice's lines get their VAT rates (docs/plans/document-amounts.md D8): an invoice made from a quotation
 * follows the quotation's method, and a product on the quotation keeps the quotation's rate, so the customer pays what
 * was quoted; a direct invoice uses the company's setting now.
 */
interface InvoiceVat {
  method: VatMethod
  companyRate: number
  quotedRates: Map<string, Prisma.Decimal>
}

export const settingsVat = (settings: Settings): InvoiceVat => ({
  method: settings.vatMethod,
  companyRate: settings.vatRate,
  quotedRates: new Map(),
})

export async function quotationVat(tx: Prisma.TransactionClient, quotationId: number, settings: Settings): Promise<InvoiceVat> {
  const quotation = await tx.quotation.findUniqueOrThrow({
    where: { id: quotationId },
    select: { vatMethod: true, items: { where: { isDeleted: false }, select: { productId: true, taxRate: true } } },
  })
  return {
    method: quotation.vatMethod,
    companyRate: settings.vatRate,
    quotedRates: new Map(quotation.items.map((item) => [item.productId, item.taxRate])),
  }
}

/**
 * The tracking type of each product on a draft's lines: an edited draft keeps it for the products it already had, even
 * if the product's has changed since (docs/plans/serial-numbers.md §C).
 */
export async function trackingTypesOnDraft(tx: Prisma.TransactionClient, invoiceId: number) {
  const lines = await tx.invoiceItem.findMany({ where: { invoiceId, isDeleted: false }, select: { productId: true, trackingType: true } })
  return new Map(lines.map((line) => [line.productId, line.trackingType]))
}

/**
 * Each line ready to save (the product's title, cost, warranty, tracking type and the line's VAT rate filled in, and its
 * amounts), and the invoice's totals and how they were worked out. The amounts come from documentAmounts, in whole
 * cents. A product already on the draft keeps the tracking type it has there (`trackingTypesBefore`).
 */
export async function buildLines(
  tx: Prisma.TransactionClient,
  items: QuotationItemInput[],
  vat: InvoiceVat,
  trackingTypesBefore: ReadonlyMap<string, TrackingType> = new Map(),
) {
  const productIds = [...new Set(items.map((item) => item.productId))]
  const products = await tx.product.findMany({
    where: { id: { in: productIds } },
    select: { id: true, sku: true, title: true, price: true, cost: true, vatRate: true, warrantyMonths: true, trackingType: true, isDeleted: true },
  })
  const byId = new Map(products.map((product) => [product.id, product]))
  const trackingTypeOf = (productId: string) => trackingTypesBefore.get(productId) ?? byId.get(productId)?.trackingType
  // A serial-tracked product is on one line, so the units it needs before finalizing are that line's quantity.
  const serialProducts = items.map((item) => item.productId).filter((productId) => trackingTypeOf(productId) === "serial")
  const twice = serialProducts.find((productId, index) => serialProducts.indexOf(productId) !== index)
  if (twice) throw new BadRequestError(`${byId.get(twice)?.sku ?? twice} is tracked by serial number: put all of it on one line`)

  const companyRate = toHundredths(new Prisma.Decimal(vat.companyRate))
  const inputs = items.map((item, index) => {
    const product = byId.get(item.productId)
    if (!product || product.isDeleted) throw new BadRequestError(`Line ${index + 1}: product ${item.productId} doesn't exist or is deleted`)
    const quotedRate = vat.quotedRates.get(product.id)
    const productRate = product.vatRate === null ? null : toHundredths(product.vatRate)
    return {
      item,
      product,
      // What documentAmounts calculates with, in hundredths (cents, or hundredths of a %).
      quantity: BigInt(item.quantity),
      unitPrice: toHundredths(roundMoney(item.unitPrice ?? product.price)),
      discountType: item.discountType,
      discountValue: toHundredths(roundMoney(item.discountValue)),
      vatRate: quotedRate === undefined ? lineVatRate(vat.method, companyRate, productRate) : toHundredths(quotedRate),
    }
  })
  const amounts = calculateAmounts(inputs)

  const lines = amounts.lines.map((line, index) => ({
    lineNo: index + 1,
    productId: line.product.id,
    description: line.item.description ?? line.product.title,
    quantity: line.item.quantity,
    unitPrice: fromHundredths(line.unitPrice),
    unitCost: line.product.cost,
    warrantyMonths: line.product.warrantyMonths,
    trackingType: trackingTypeOf(line.product.id)!,
    discountType: line.discountType,
    discountValue: fromHundredths(line.discountValue),
    taxRate: fromHundredths(line.vatRate),
    subtotal: fromHundredths(line.subtotal),
    discountAmount: fromHundredths(line.discount),
    taxAmount: fromHundredths(line.vat),
    lineTotal: fromHundredths(line.total),
  }))
  const totals = {
    subtotal: fromHundredths(amounts.subtotal),
    discountTotal: fromHundredths(amounts.discount),
    taxTotal: fromHundredths(amounts.vat),
    grandTotal: fromHundredths(amounts.grandTotal),
    vatMethod: vat.method,
    calculationVersion: CALCULATION_VERSION,
  }
  return { lines, totals }
}
