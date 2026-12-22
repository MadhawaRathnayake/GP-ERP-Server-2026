import type { Prisma } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { ForbiddenError, NotFoundError } from "#http/errors.js"
import { paginate, searchWords } from "#http/pagination.js"
import type { Actor } from "#security/auth.plugin.js"
import type { PermissionKey } from "#security/permissions.js"
import { approveOnSave, listApprovals, recordApproval, savedStatus } from "#modules/admin/approvals/approvals.service.js"
import {
  NoStockWithoutSerialError,
  SerialItemsNotAvailableError,
  SerialsNeededError,
} from "#modules/warehouse/serial-items/serial-items.errors.js"
import {
  assertSerialsFree,
  assertStockWithoutSerialCovers,
  registerUnits,
  removeUnits,
  stockWithoutSerial,
} from "#modules/warehouse/serial-items/serial-items.service.units.js"
import { NotEnoughStockError } from "#modules/warehouse/stock/stock.errors.js"
import { adjust, lockProducts } from "#modules/warehouse/stock/stock.service.js"
import { pickedWarehouse } from "#modules/warehouse/warehouses/warehouses.service.js"
import { NotAdjustmentRequesterError, ProductDeletedError, StockAdjustmentNotPendingError, TrackingMismatchError } from "./products.errors.js"
import { stockChangeOf } from "./products.rules.js"
import { adjustedProductStock, type ListStockAdjustmentsQuery, type StockAdjustmentBody, type StockAdjustmentChange, stockAdjustmentChange } from "./products.schema.js"
import { getProduct } from "./products.service.js"

// Stock changed by hand, with no document behind it, so it needs approval (Admin → Approvals, docs/decisions/
// document-lifecycles.md rule 7). A pending adjustment moves no stock; approving it applies the change as it was asked,
// checked again against the stock of that moment. With approval off it is applied at once and approved automatically.

const SCREEN = "STOCK_ADJUSTMENTS"

type Tx = Prisma.TransactionClient

interface Adjustment {
  productId: string
  warehouseId: number
  reason: string
  change: StockAdjustmentChange
}

const adjustmentSelect = {
  id: true,
  status: true,
  productId: true,
  warehouseId: true,
  reason: true,
  change: true,
  createdBy: true,
  createdAt: true,
  product: { select: { id: true, sku: true, title: true } },
  creator: { select: { id: true, name: true } },
} satisfies Prisma.StockAdjustmentSelect

interface Viewer {
  id: string
  permissions: readonly string[]
}

/** STOCK_ADJUSTMENTS.VIEW sees every adjustment; PRODUCTS.ADJUST_STOCK alone sees only the user's own. */
export const SEE_ADJUSTMENTS_PERMISSIONS: readonly PermissionKey[] = ["STOCK_ADJUSTMENTS.VIEW", "PRODUCTS.ADJUST_STOCK"]

/** The adjustments the viewer may see: all, or only their own; 403 when neither. */
function visibleTo({ id, permissions }: Viewer): Prisma.StockAdjustmentWhereInput {
  if (permissions.includes("STOCK_ADJUSTMENTS.VIEW")) return {}
  if (permissions.includes("PRODUCTS.ADJUST_STOCK")) return { createdBy: id }
  throw new ForbiddenError(SEE_ADJUSTMENTS_PERMISSIONS.join(" or "))
}

function matchesWord(word: string): Prisma.StockAdjustmentWhereInput {
  const contains = { contains: word, mode: "insensitive" } as const
  return { OR: [{ reason: contains }, { product: { sku: contains } }, { product: { title: contains } }] }
}

export function listStockAdjustments({ status, productId, q, ...page }: ListStockAdjustmentsQuery, viewer: Viewer) {
  const where: Prisma.StockAdjustmentWhereInput = {
    isDeleted: false,
    ...visibleTo(viewer),
    ...(status && { status }),
    ...(productId && { productId }),
    AND: searchWords(q).map(matchesWord),
  }
  return paginate(
    page,
    async (args) => (await db.stockAdjustment.findMany({ where, select: adjustmentSelect, orderBy: { id: "desc" }, ...args })).map(toResponse),
    () => db.stockAdjustment.count({ where }),
  )
}

/** One adjustment, if the viewer may see it; someone else's is 404 to a user who sees only their own. */
export async function getStockAdjustmentFor(id: number, viewer: Viewer) {
  await assertVisible(id, viewer)
  return getStockAdjustment(id)
}

async function assertVisible(id: number, viewer: Viewer) {
  const visible = await db.stockAdjustment.count({ where: { id, isDeleted: false, ...visibleTo(viewer) } })
  if (!visible) throw new NotFoundError("Stock adjustment", String(id))
}

export async function getStockAdjustment(id: number) {
  const row = await db.stockAdjustment.findFirst({ where: { id, isDeleted: false }, select: adjustmentSelect })
  if (!row) throw new NotFoundError("Stock adjustment", String(id))
  const [approvals, product] = await Promise.all([listApprovals(SCREEN, id), getProduct(row.productId)])
  return { adjustment: toResponse(row), approvals, product: adjustedProductStock.parse(product) }
}

/** Saves the adjustment: pending when stock adjustments need approval, else applied at once. */
export async function adjustStock(productId: string, { warehouseId, reason, ...change }: StockAdjustmentBody, actor: Actor) {
  const id = await db.$transaction(async (tx) => {
    await assertAdjustable(tx, { productId, warehouseId, reason, change })
    const status = await savedStatus(SCREEN, tx)
    if (status === "pending") await assertPossibleNow(tx, { productId, warehouseId, reason, change })
    const saved = await tx.stockAdjustment.create({
      data: { status, productId, warehouseId, reason, change, createdBy: actor.id },
      select: { id: true },
    })
    if (status === "approved") {
      await applyAdjustment(tx, { productId, warehouseId, reason, change }, actor)
      await approveOnSave(tx, SCREEN, saved.id, actor)
    }
    return saved.id
  })
  return getStockAdjustment(id)
}

export async function approveStockAdjustment(id: number, actor: Actor) {
  await db.$transaction(async (tx) => {
    const adjustment = await lockPendingAdjustment(tx, id)
    await assertAdjustable(tx, adjustment)
    await applyAdjustment(tx, adjustment, actor)
    await markDecided(tx, id, "approved", actor)
    await recordApproval(tx, { screen: SCREEN, documentId: id, decision: "approved" }, actor)
  })
  return getStockAdjustment(id)
}

export async function rejectStockAdjustment(id: number, reason: string, actor: Actor) {
  await db.$transaction(async (tx) => {
    await lockPendingAdjustment(tx, id)
    await markDecided(tx, id, "rejected", actor)
    await recordApproval(tx, { screen: SCREEN, documentId: id, decision: "rejected", reason }, actor)
  })
  return getStockAdjustment(id)
}

/** The one who asked takes a pending adjustment back. */
export async function cancelStockAdjustment(id: number, actor: Actor, viewer: Viewer) {
  await assertVisible(id, viewer)
  await db.$transaction(async (tx) => {
    const adjustment = await lockPendingAdjustment(tx, id)
    if (adjustment.createdBy !== actor.id) throw new NotAdjustmentRequesterError(id)
    await markDecided(tx, id, "cancelled", actor)
    await recordApproval(tx, { screen: SCREEN, documentId: id, decision: "withdrawn" }, actor)
  })
  return getStockAdjustment(id)
}

async function lockPendingAdjustment(tx: Tx, id: number) {
  await tx.$executeRaw`SELECT 1 FROM "StockAdjustment" WHERE id = ${id} FOR UPDATE`
  const row = await tx.stockAdjustment.findUnique({ where: { id }, select: adjustmentSelect })
  if (!row) throw new NotFoundError("Stock adjustment", String(id))
  if (row.status !== "pending") throw new StockAdjustmentNotPendingError(id, row.status)
  return { ...row, change: stockAdjustmentChange.parse(row.change) }
}

/** Locks the product, as every stock movement does, so a concurrent sale can't take the same stock. */
async function assertAdjustable(tx: Tx, { productId, warehouseId, change }: Adjustment) {
  await lockProducts(tx, [productId])
  const product = await tx.product.findUnique({ where: { id: productId }, select: { sku: true, trackingType: true, isDeleted: true } })
  if (!product) throw new NotFoundError("Product", productId)
  if (product.isDeleted) throw new ProductDeletedError(product.sku)
  if ((change.add || change.register) && product.trackingType !== "serial") throw new TrackingMismatchError(product.sku)
  await pickedWarehouse(tx, warehouseId)
}

/**
 * Refuses at once a request that couldn't be applied with today's stock, so nobody approves an impossible one. Reads
 * only; approving checks everything again, as stock may change while it waits.
 */
async function assertPossibleNow(tx: Tx, { productId, warehouseId, change }: Adjustment) {
  const product = await tx.product.findUniqueOrThrow({ where: { id: productId }, select: { sku: true, stockAvailable: true } })
  const taken = -stockChangeOf(change)
  if (taken > 0) await assertEnoughToTake(tx, { productId, sku: product.sku, stockAvailable: product.stockAvailable }, warehouseId, taken)
  if (change.quantity !== undefined && change.quantity < 0) {
    const withoutSerial = await stockWithoutSerial(tx, productId)
    if (withoutSerial < -change.quantity) throw new SerialsNeededError(product.sku, -change.quantity - Math.max(withoutSerial, 0))
  }
  if (change.remove) await assertUnitsInStock(tx, productId, change.remove)
  const newUnits = change.add ?? change.register
  if (newUnits) await assertSerialsFree(tx, newUnits.map((unit) => unit.serialNumber))
  if (change.register) {
    const withoutSerial = await stockWithoutSerial(tx, productId)
    if (withoutSerial < change.register.length) throw new NoStockWithoutSerialError(product.sku, Math.max(withoutSerial, 0))
  }
}

async function assertEnoughToTake(tx: Tx, product: { productId: string; sku: string; stockAvailable: number }, warehouseId: number, taken: number) {
  const level = await tx.stockLevel.findUnique({
    where: { productId_warehouseId: { productId: product.productId, warehouseId } },
    select: { onHand: true, reserved: true },
  })
  const free = (level?.onHand ?? 0) - (level?.reserved ?? 0)
  const shortfall = (figure: string, has: number) => ({ productId: product.productId, sku: product.sku, figure, has, needed: taken })
  if (free < taken) throw new NotEnoughStockError([shortfall("free in the warehouse (on hand − reserved)", free)])
  if (product.stockAvailable < taken) throw new NotEnoughStockError([shortfall("available", product.stockAvailable)])
}

async function assertUnitsInStock(tx: Tx, productId: string, ids: readonly number[]) {
  const units = await tx.serialItem.findMany({
    where: { id: { in: [...ids] }, productId, status: "inStock", isDeleted: false },
    select: { id: true },
  })
  const missing = ids.filter((id) => !units.some((unit) => unit.id === id))
  if (missing.length > 0) throw new SerialItemsNotAvailableError(missing.map((id) => `#${id}`))
}

/**
 * Moves the stock. The stock module refuses (409 NOT_ENOUGH_STOCK) taking on hand in the warehouse or available stock
 * below zero; the serial module refuses units not in stock, serials already used, and stock that has serials.
 */
async function applyAdjustment(tx: Tx, { productId, warehouseId, reason, change }: Adjustment, actor: Actor) {
  const { quantity, add, remove, register } = change
  const changeStock = (amount: number) => adjust(tx, warehouseId, [{ productId, quantity: amount }], { remarks: reason }, actor)
  if (quantity !== undefined) {
    await changeStock(quantity)
    await assertStockWithoutSerialCovers(tx, productId, -quantity)
  }
  if (add) {
    await changeStock(add.length)
    await registerUnits(tx, productId, add, { warehouseId, remarks: reason }, actor)
  }
  if (remove) {
    await removeUnits(tx, productId, remove, reason, actor)
    await changeStock(-remove.length)
  }
  if (register) {
    await registerUnits(tx, productId, register, { warehouseId, remarks: `Registered for stock already counted: ${reason}` }, actor)
  }
  await tx.product.update({ where: { id: productId }, data: { modifiedBy: actor.id, modifiedAt: new Date() } })
}

function markDecided(tx: Tx, id: number, status: "approved" | "rejected" | "cancelled", actor: Actor) {
  return tx.stockAdjustment.update({ where: { id }, data: { status, modifiedBy: actor.id, modifiedAt: new Date() } })
}

function toResponse(row: Prisma.StockAdjustmentGetPayload<{ select: typeof adjustmentSelect }>) {
  const change = stockAdjustmentChange.parse(row.change)
  return { ...row, change, stockChange: stockChangeOf(change) }
}
