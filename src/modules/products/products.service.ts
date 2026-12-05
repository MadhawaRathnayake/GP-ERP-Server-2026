import type { Prisma, Product } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { BadRequestError, NotFoundError } from "#http/errors.js"
import { type SyncQuery, paginate, selectOf, syncWindow } from "#http/pagination.js"
import type { Actor } from "#security/auth.plugin.js"
import { addUnits, countUnitsIn, removeUnits } from "#modules/serial-items/serial-items.service.js"
import { adjust, stockLevelsOnHand, withStockOnHand } from "#modules/stock/stock.service.js"
import { pickedWarehouse } from "#modules/warehouses/warehouses.service.js"
import {
  NothingToRegisterError,
  ProductDeletedError,
  ProductHasStockError,
  TrackingMismatchError,
  TrackingTypeLockedError,
} from "./products.errors.js"
import type { CreateProductBody, ListProductsQuery, StockAdjustmentBody, UpdateProductBody } from "./products.schema.js"
import { productRow } from "./products.schema.js"

// Product holds the current price, cost and stock; every change to them is also recorded as a movement, in the same
// transaction, so the movement tables are the full history and the product row is always their latest value. Price
// and cost change on the product form; stock only through documents (GRNs, invoices) and adjustStock.
// Every product returned carries its on hand per warehouse (`stockOnHand`), read through the stockLevels relation.

/** For a full product: `include` it, then pass the product through withStockOnHand. */
const withStockLevels = { stockLevels: stockLevelsOnHand } satisfies Prisma.ProductInclude

/** A row of the list every client keeps (productRow). */
const rowSelect = { ...selectOf(productRow.omit({ stockOnHand: true })), stockLevels: stockLevelsOnHand } satisfies Prisma.ProductSelect

export function listProducts({ sku, categoryId, includeDeleted, ...page }: ListProductsQuery) {
  const where: Prisma.ProductWhereInput = {
    ...(sku && { sku: { contains: sku, mode: "insensitive" } }),
    ...(categoryId && { categoryId }),
    ...(!includeDeleted && { isDeleted: false }),
  }
  return paginate(
    page,
    async (args) => (await db.product.findMany({ where, include: withStockLevels, orderBy: { createdAt: "desc" }, ...args })).map(withStockOnHand),
    () => db.product.count({ where }),
  )
}

/** The list every client keeps: every live row, or the rows changed since its last sync (pagination.ts → Sync). */
export async function syncProducts(query: SyncQuery) {
  const { where, syncedAt } = await syncWindow(query)
  const rows = await db.product.findMany({ where, select: rowSelect, orderBy: { createdAt: "desc" } })
  return { rows: rows.map(withStockOnHand), syncedAt }
}

/**
 * Just these products, e.g. the ones a live `product` event named. Deleted ones too (`isDeleted`), so a client
 * keeping the list can take them out.
 */
export async function listProductsByIds(ids: string[]) {
  const rows = await db.product.findMany({ where: { id: { in: ids } }, select: rowSelect, orderBy: { id: "asc" } })
  return rows.map(withStockOnHand)
}

export async function getProduct(id: string) {
  const product = await db.product.findUnique({ where: { id }, include: withStockLevels })
  if (!product) throw new NotFoundError("Product", id)
  return withStockOnHand(product)
}

export async function createProduct(data: CreateProductBody, actor: Actor) {
  await assertActiveCategory(data.categoryId)
  return db.$transaction(async (tx) => {
    const product = await tx.product.create({ data: { ...data, createdBy: actor.id }, include: withStockLevels })
    await recordMovements(tx, null, product, actor, "Opening values")
    return withStockOnHand(product)
  })
}

// Duplicate sku → P2002 → 409 (platform/http/error-handler.plugin.ts).
export async function updateProduct(id: string, data: UpdateProductBody, actor: Actor) {
  if (data.categoryId) await assertActiveCategory(data.categoryId)
  return db.$transaction(async (tx) => {
    // Locks the row, so two edits at once can't both record the same "previous" value.
    await tx.$executeRaw`SELECT 1 FROM "Product" WHERE id = ${id} FOR UPDATE`
    const before = await tx.product.findUnique({ where: { id } })
    if (!before) throw new NotFoundError("Product", id)
    if (data.trackingType && data.trackingType !== before.trackingType && (await isTrackingInUse(tx, before))) {
      throw new TrackingTypeLockedError(before.sku)
    }
    if (data.isDeleted === true && !before.isDeleted) await assertNoStock(tx, before)
    const product = await tx.product.update({
      where: { id },
      data: { ...data, modifiedBy: actor.id, modifiedAt: new Date() },
      include: withStockLevels,
    })
    await recordMovements(tx, before, product, actor, "Edited on the product form")
    return withStockOnHand(product)
  })
}

/**
 * Refuses deleting a product that still holds stock (on hand in any warehouse, which includes what is committed or
 * reserved, or in transit). Runs under the product's row lock, which every stock movement takes too.
 */
async function assertNoStock(tx: Prisma.TransactionClient, product: Pick<Product, "id" | "sku" | "stockInTransit">) {
  const { _sum } = await tx.stockLevel.aggregate({ where: { productId: product.id }, _sum: { onHand: true } })
  const onHand = _sum.onHand ?? 0
  if (onHand > 0 || product.stockInTransit > 0) throw new ProductHasStockError(product.sku, onHand, product.stockInTransit)
}

/** Products are never deleted: they're deactivated, so their history stays. `PATCH { isDeleted: false }` restores one. */
export async function deleteProduct(id: string, actor: Actor) {
  await updateProduct(id, { isDeleted: true }, actor)
}

/**
 * Changes stock on hand in the picked warehouse by hand, recorded as a StockMovement with the reason. A quantity-tracked product takes a signed quantity. A serial-tracked one adds units (stock up),
 * removes units in stock (stock down), or registers serials for old stock that has none (stock unchanged), each unit
 * with its own movement (modules/serial-items). Stock that is committed to an invoice can't be taken out.
 */
export async function adjustStock(id: string, { warehouseId, reason, quantity, add, remove, register }: StockAdjustmentBody, actor: Actor) {
  return db.$transaction(async (tx) => {
    // Locked like invoices and GRNs lock it, so a concurrent sale can't take the same stock.
    await tx.$executeRaw`SELECT 1 FROM "Product" WHERE id = ${id} FOR UPDATE`
    const before = await tx.product.findUnique({ where: { id }, select: { sku: true, trackingType: true, isDeleted: true } })
    if (!before) throw new NotFoundError("Product", id)
    if (before.isDeleted) throw new ProductDeletedError(before.sku)
    if ((quantity !== undefined) !== (before.trackingType === "quantity")) throw new TrackingMismatchError(before.sku, before.trackingType)

    await pickedWarehouse(tx, warehouseId)
    let change = quantity ?? 0
    if (add) {
      await addUnits(tx, id, add, { warehouseId, remarks: reason }, actor)
      change = add.length
    } else if (remove) {
      await removeUnits(tx, id, warehouseId, remove, reason, actor)
      change = -remove.length
    } else if (register) {
      const level = await tx.stockLevel.findUnique({ where: { productId_warehouseId: { productId: id, warehouseId } }, select: { onHand: true } })
      const withoutSerial = (level?.onHand ?? 0) - (await countUnitsIn(tx, id, warehouseId))
      if (register.length > withoutSerial) throw new NothingToRegisterError(before.sku, withoutSerial)
      await addUnits(tx, id, register, { warehouseId, remarks: `Registered for stock already counted: ${reason}` }, actor)
    }
    if (change === 0) return withStockOnHand(await tx.product.findUniqueOrThrow({ where: { id }, include: withStockLevels }))

    // Refused (409 NOT_ENOUGH_STOCK) when it would take on hand in the warehouse, or available stock, below zero.
    await adjust(tx, warehouseId, [{ productId: id, quantity: change }], { remarks: reason }, actor)
    return withStockOnHand(
      await tx.product.update({ where: { id }, data: { modifiedBy: actor.id, modifiedAt: new Date() }, include: withStockLevels }),
    )
  })
}

/** Writes a movement for each of price and cost that differs between `before` (null = new product) and `after`. */
async function recordMovements(tx: Prisma.TransactionClient, before: Product | null, after: Product, actor: Actor, remarks: string) {
  const audit = { productId: after.id, remarks, createdBy: actor.id }
  if (!before || !after.price.equals(before.price)) {
    await tx.priceMovement.create({ data: { ...audit, previousPrice: before?.price ?? null, price: after.price } })
  }
  if (!before || !after.cost.equals(before.cost)) {
    await tx.costMovement.create({ data: { ...audit, previousCost: before?.cost ?? null, cost: after.cost } })
  }
}

/**
 * Whether stock has been counted under the product's tracking type: it has stock (available, committed or in transit),
 * serial-numbered units, GRN deliveries or invoice lines. GRNs and invoices handle stock by the product's tracking type at each step (serials
 * added, finalize, cancel), so changing it then would count the same goods twice or never.
 */
async function isTrackingInUse(tx: Prisma.TransactionClient, product: Pick<Product, "id" | "stockAvailable" | "stockCommitted" | "stockInTransit">) {
  if (product.stockAvailable !== 0 || product.stockCommitted !== 0 || product.stockInTransit !== 0) return true
  const productId = product.id
  const [units, delivered, invoiced] = await Promise.all([
    tx.serialItem.count({ where: { productId } }),
    tx.goodsReceivedNoteDeliveryItem.count({ where: { productId, isDeleted: false } }),
    tx.invoiceItem.count({ where: { productId, isDeleted: false } }),
  ])
  return units + delivered + invoiced > 0
}

async function assertActiveCategory(id: string) {
  const category = await db.category.findUnique({ where: { id }, select: { isDeleted: true } })
  if (!category || category.isDeleted) throw new BadRequestError(`Category ${id} doesn't exist or is deleted`)
}
