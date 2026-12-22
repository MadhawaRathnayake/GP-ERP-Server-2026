import { Prisma, type InvoiceStatus } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import type { Actor } from "#security/auth.plugin.js"
import { commit, lockProducts, release, returnIssued } from "#modules/warehouse/stock/stock.service.js"
import { assertStockWithoutSerialCovers } from "#modules/warehouse/serial-items/serial-items.service.units.js"
import { invoiceStockOnTransfers } from "#modules/warehouse/stock-transfers/stock-transfers.service.js"
import { InsufficientStockError } from "./invoices.errors.js"
import { quantitiesByProduct, stockShortages, type StockNeed } from "./invoices.rules.js"
import { releaseAllPicks, returnSoldUnits, sellPickedUnits } from "./invoices.service.serials.js"

// The stock of a sales or warranty invoice: checked before a draft is saved, committed on finalizing, given back on
// cancelling. Each function runs inside the caller's transaction, after it has locked the invoice; products are locked
// in id order (quantitiesByProduct sorts them), so two invoices can't deadlock.

/**
 * Finalizing's stock, in the caller's transaction after it has locked the invoice: the serial-tracked lines must have all
 * their units scanned, and every scanned unit is sold on it; then its stock is committed (409 when not enough is
 * available), and what went without a unit must have come out of the stock without a serial number (409 SERIALS_NEEDED).
 * Also used by warranty invoices.
 */
export async function finalizeStock(
  tx: Prisma.TransactionClient,
  invoiceId: number,
  invoiceNumber: string,
  items: Parameters<typeof sellPickedUnits>[3],
  actor: Actor,
) {
  const needs = quantitiesByProduct(items)
  await lockProducts(tx, needs.map((need) => need.productId))
  await assertStock(needs, tx)
  await sellPickedUnits(tx, invoiceId, invoiceNumber, items, actor)
  await commit(tx, needs, { invoiceId, reference: invoiceNumber, remarks: "Invoice finalized" }, actor)
  for (const { productId, quantity } of needs) {
    const scanned = await tx.serialItem.count({ where: { invoiceId, productId, status: "sold" } })
    await assertStockWithoutSerialCovers(tx, productId, quantity - scanned)
  }
}

/**
 * A sales invoice's cancel, in the caller's transaction after it has checked that its delivery note is cancelled, so the
 * goods never left. A finalized one's still-committed stock is released (what is on a stock transfer becomes available
 * when the transfer gives it back) and its sold units go back in stock; any other's scanned units are released.
 */
export async function cancelSaleStock(
  tx: Prisma.TransactionClient,
  invoiceId: number,
  invoice: { status: InvoiceStatus; invoiceNumber: string | null; items: readonly StockNeed[] },
  actor: Actor,
) {
  if (invoice.status !== "finalized") return releaseAllPicks(tx, invoiceId, actor)
  const needs = quantitiesByProduct(invoice.items)
  const source = { invoiceId, reference: invoice.invoiceNumber, remarks: "Invoice cancelled" }
  await lockProducts(tx, needs.map((need) => need.productId))
  await release(tx, await stillCommitted(tx, invoiceId, needs), source, actor)
  await returnSoldUnits(tx, invoiceId, invoice.invoiceNumber, null, actor)
}

/**
 * A warranty invoice's cancel, in the caller's transaction after it has locked the invoice. A finalized one's stock
 * becomes available again: released when its delivery note wasn't issued, returned into the warehouse it was issued
 * from when it was (a reverse issue); its units go back in stock and its delivery note is cancelled with it. Any other's
 * scanned units are released.
 */
export async function cancelStock(
  tx: Prisma.TransactionClient,
  invoiceId: number,
  invoice: {
    status: InvoiceStatus
    invoiceNumber: string | null
    items: readonly StockNeed[]
    deliveryNote: { status: string; warehouseId: number | null } | null
  },
  actor: Actor,
) {
  if (invoice.status === "finalized") {
    const needs = quantitiesByProduct(invoice.items)
    const source = { invoiceId, reference: invoice.invoiceNumber, remarks: "Invoice cancelled" }
    // DeliveryNote_issued_warehouse_check: an issued note always has its warehouse. A delivered one was issued first.
    const left = invoice.deliveryNote?.status === "issued" || invoice.deliveryNote?.status === "delivered"
    const issuedFrom = left ? invoice.deliveryNote!.warehouseId! : null
    await lockProducts(tx, needs.map((need) => need.productId))
    if (issuedFrom === null) await release(tx, await stillCommitted(tx, invoiceId, needs), source, actor)
    else await returnIssued(tx, issuedFrom, needs, source, actor)
    await returnSoldUnits(tx, invoiceId, invoice.invoiceNumber, issuedFrom, actor)
  } else {
    await releaseAllPicks(tx, invoiceId, actor)
  }
  const now = new Date()
  await tx.deliveryNote.updateMany({
    where: { invoiceId, status: { not: "cancelled" } },
    data: { status: "cancelled", modifiedBy: actor.id, modifiedAt: now },
  })
}

/**
 * Refuses (409) when the lines need more of a product than is available. Before saving a draft it's an early warning;
 * finalizing checks again inside its transaction (`tx`), with the products locked, and that check is the one that counts.
 */
export async function assertStock(lines: readonly StockNeed[], tx?: Prisma.TransactionClient) {
  const needs = quantitiesByProduct(lines)
  if (needs.length === 0) return
  const args = {
    where: { id: { in: needs.map((need) => need.productId) } },
    select: { id: true, sku: true, stockAvailable: true },
  } satisfies Prisma.ProductFindManyArgs
  const levels = tx ? await tx.product.findMany(args) : await db.product.findMany(args)
  const shortages = stockShortages(needs, levels)
  if (shortages.length > 0) throw new InsufficientStockError(shortages)
}

/**
 * What of a finalized invoice's stock is still committed to it: its quantities less what is on stock transfers (moved
 * there from the commitment; those goods become available when the transfer is received or given back).
 */
async function stillCommitted(tx: Prisma.TransactionClient, invoiceId: number, needs: readonly StockNeed[]) {
  const onTransfers = await invoiceStockOnTransfers(tx, invoiceId)
  return needs.map(({ productId, quantity }) => ({
    productId,
    quantity: quantity - onTransfers.filter((line) => line.productId === productId).reduce((total, line) => total + line.quantity, 0),
  }))
}
