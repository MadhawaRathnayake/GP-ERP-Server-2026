import { Prisma, type StockMovementKind } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { NotFoundError } from "#http/errors.js"
import { paginate } from "#http/pagination.js"
import type { Actor } from "#security/auth.plugin.js"
import { NotEnoughStockError, type StockShortfall } from "./stock.errors.js"
import type { ListStockMovementsQuery } from "./stock.schema.js"

// The stock model (docs/plans/warehouses.md §3). Each product has available stock (can still be sold), committed
// stock (sold on a finalized invoice, not yet issued) and stock in transit (on a stock transfer, from step 7b); what
// is physically on a shelf is StockLevel.onHand per warehouse. Every change goes through one of the movement functions
// below, which change those figures together and write a StockMovement, so the rule
//   available = Σ on hand − committed
// always holds (checkStock reports any product that breaks it). No other module writes these columns.

/**
 * On hand per warehouse, as a product query's `stockLevels` relation: only the warehouses holding some, in id order.
 * Pass the result through withStockOnHand to give it the API's name.
 */
export const stockLevelsOnHand = {
  where: { onHand: { gt: 0 } },
  select: { warehouseId: true, onHand: true },
  orderBy: { warehouseId: "asc" },
} satisfies Prisma.Product$stockLevelsArgs

/** A product read with `stockLevels: stockLevelsOnHand`, with them as `stockOnHand` (modules/stock/stock.schema.ts). */
export function withStockOnHand<T extends { stockLevels: { warehouseId: number; onHand: number }[] }>({ stockLevels, ...product }: T) {
  return { ...product, stockOnHand: stockLevels }
}

/** Current stock of every active product: what a client loads to catch up on changes it may have missed. */
export async function listStockLevels() {
  const products = await db.product.findMany({
    where: { isDeleted: false },
    select: { id: true, stockAvailable: true, stockCommitted: true, stockInTransit: true, stockLevels: stockLevelsOnHand, stockVersion: true },
    orderBy: { id: "asc" },
  })
  return products.map(withStockOnHand)
}

/** A product's stock movements, newest first. */
export function listStockMovements({ productId, ...page }: ListStockMovementsQuery) {
  const where = { productId, isDeleted: false }
  return paginate(
    page,
    (args) =>
      db.stockMovement.findMany({
        where,
        select: {
          id: true,
          kind: true,
          warehouseId: true,
          quantity: true,
          balanceAfter: true,
          reference: true,
          remarks: true,
          invoiceId: true,
          goodsReceivedNoteId: true,
          creator: { select: { id: true, name: true } },
          createdAt: true,
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        ...args,
      }),
    () => db.stockMovement.count({ where }),
  )
}

export interface StockChange {
  productId: string
  quantity: number // units moved; only adjust() takes a signed quantity
}

/** What the movements of one change share: the reason, and the source document (an invoice or a GRN) with its number. */
export type StockMovementSource = Pick<Prisma.StockMovementUncheckedCreateInput, "remarks" | "reference" | "invoiceId" | "goodsReceivedNoteId">

type Tx = Prisma.TransactionClient

/** Goods arrived in a warehouse (a GRN delivery or its serials): on hand and available go up. */
export const receive = (tx: Tx, warehouseId: number, changes: readonly StockChange[], source: StockMovementSource, actor: Actor) =>
  move(tx, "received", warehouseId, changes, source, actor)

/** An invoice is finalized: its goods are sold, so no longer available, but still on the shelf until issued. */
export const commit = (tx: Tx, changes: readonly StockChange[], source: StockMovementSource, actor: Actor) =>
  move(tx, "committed", null, changes, source, actor)

/** A finalized invoice is cancelled before its delivery note was issued: its goods are available again. */
export const release = (tx: Tx, changes: readonly StockChange[], source: StockMovementSource, actor: Actor) =>
  move(tx, "released", null, changes, source, actor)

/** A delivery note is issued: the committed goods leave the warehouse. */
export const issue = (tx: Tx, warehouseId: number, changes: readonly StockChange[], source: StockMovementSource, actor: Actor) =>
  move(tx, "issued", warehouseId, changes, source, actor)

/** A finalized invoice is cancelled after its delivery note was issued: the goods come back into that warehouse. */
export const returnIssued = (tx: Tx, warehouseId: number, changes: readonly StockChange[], source: StockMovementSource, actor: Actor) =>
  move(tx, "returned", warehouseId, changes, source, actor)

/** A stock adjustment: a signed quantity added to on hand in the warehouse, and to available. */
export const adjust = (tx: Tx, warehouseId: number, changes: readonly StockChange[], source: StockMovementSource, actor: Actor) =>
  move(tx, "adjusted", warehouseId, changes, source, actor)

/** What one unit of each kind does to the figures. */
const effects: Record<Exclude<StockMovementKind, "imported">, { available: number; committed: number; onHand: number }> = {
  received: { available: 1, committed: 0, onHand: 1 },
  committed: { available: -1, committed: 1, onHand: 0 },
  released: { available: 1, committed: -1, onHand: 0 },
  issued: { available: 0, committed: -1, onHand: -1 },
  returned: { available: 1, committed: 0, onHand: 1 },
  adjusted: { available: 1, committed: 0, onHand: 1 },
}

/**
 * Applies one kind of movement to each product, in the caller's transaction, and records a StockMovement each.
 * Products are locked in id order (the order invoices and GRNs lock them in, so two documents can't deadlock), then
 * every figure is checked: if any would go below zero nothing is changed (409 NOT_ENOUGH_STOCK). Zero quantities are
 * skipped.
 */
async function move(
  tx: Tx,
  kind: keyof typeof effects,
  warehouseId: number | null,
  changes: readonly StockChange[],
  source: StockMovementSource,
  actor: Actor,
) {
  const moved = changes.filter((change) => change.quantity !== 0)
  if (moved.length === 0) return
  if (kind !== "adjusted" && moved.some((change) => change.quantity < 0)) throw new Error(`A ${kind} movement takes positive quantities`)
  const ids = [...new Set(moved.map((change) => change.productId))]
  if (ids.length !== moved.length) throw new Error("A product is listed twice in one stock movement")

  const products = await tx.$queryRaw<{ id: string; sku: string; stockAvailable: number; stockCommitted: number }[]>`
    SELECT id, sku, "stockAvailable", "stockCommitted" FROM "Product" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`
  const missing = ids.find((id) => !products.some((product) => product.id === id))
  if (missing) throw new NotFoundError("Product", missing)
  const levels =
    warehouseId === null
      ? []
      : await tx.stockLevel.findMany({ where: { warehouseId, productId: { in: ids } }, select: { productId: true, onHand: true } })
  const warehouse = warehouseId === null ? null : await tx.warehouse.findUniqueOrThrow({ where: { id: warehouseId }, select: { name: true } })

  const effect = effects[kind]
  const shortfalls: StockShortfall[] = []
  const planned = products.map((product) => {
    const { quantity } = moved.find((change) => change.productId === product.id)!
    const before = {
      available: product.stockAvailable,
      committed: product.stockCommitted,
      onHand: levels.find((level) => level.productId === product.id)?.onHand ?? 0,
    }
    const delta = { available: effect.available * quantity, committed: effect.committed * quantity, onHand: effect.onHand * quantity }
    const figures = [
      { name: "available", before: before.available, delta: delta.available },
      { name: "committed", before: before.committed, delta: delta.committed },
      { name: `on hand in ${warehouse?.name ?? "no warehouse"}`, before: before.onHand, delta: delta.onHand },
    ]
    for (const figure of figures) {
      if (figure.before + figure.delta < 0) {
        shortfalls.push({ productId: product.id, sku: product.sku, figure: figure.name, has: figure.before, needed: -figure.delta })
      }
    }
    return { productId: product.id, before, delta }
  })
  if (shortfalls.length > 0) throw new NotEnoughStockError(shortfalls)

  const now = new Date()
  const movements: Prisma.StockMovementCreateManyInput[] = []
  for (const { productId, before, delta } of planned) {
    // On hand first, then the product: changing the product's figures sends the live stock event (migration
    // 20261204180000_live_stock_figures), which reads on hand per warehouse as it is at that moment.
    // Not an upsert: Postgres checks StockLevel_onHand_check on the row an INSERT … ON CONFLICT would insert, so taking
    // stock out of an existing row would fail. A new row only ever receives (a shortfall was refused above).
    if (warehouseId !== null && levels.some((level) => level.productId === productId)) {
      await tx.stockLevel.update({
        where: { productId_warehouseId: { productId, warehouseId } },
        data: { onHand: { increment: delta.onHand }, modifiedBy: actor.id, modifiedAt: now },
      })
    } else if (warehouseId !== null) {
      await tx.stockLevel.create({ data: { productId, warehouseId, onHand: delta.onHand, createdBy: actor.id } })
    }
    if (delta.available !== 0 || delta.committed !== 0) {
      await tx.product.update({
        where: { id: productId },
        data: { stockAvailable: { increment: delta.available }, stockCommitted: { increment: delta.committed } },
      })
    }
    // The figure the movement is about: on hand in its warehouse when it has one, else available.
    const [quantity, balanceAfter] =
      warehouseId === null ? [delta.available, before.available + delta.available] : [delta.onHand, before.onHand + delta.onHand]
    movements.push({ ...source, kind, warehouseId, productId, quantity, balanceAfter, createdBy: actor.id })
  }
  await tx.stockMovement.createMany({ data: movements })
}

export interface StockProblem {
  productId: string
  sku: string
  problem: string
}

/**
 * The products whose figures break the rule of the stock model (§3): available isn't on hand − committed, stock is in
 * transit while no transfers exist yet (step 7b), or a warehouse holds more serial units than its stock. Empty when
 * stock is right. `productIds` limits the check to those products.
 */
export async function checkStock(productIds?: readonly string[]): Promise<StockProblem[]> {
  const only = productIds?.length ? Prisma.sql`AND p.id IN (${Prisma.join(productIds)})` : Prisma.empty
  const figures = await db.$queryRaw<{ productId: string; sku: string; available: number; committed: number; inTransit: number; onHand: number }[]>`
    SELECT p.id AS "productId", p.sku, p."stockAvailable" AS available, p."stockCommitted" AS committed,
           p."stockInTransit" AS "inTransit", COALESCE(o."onHand", 0)::int AS "onHand"
    FROM "Product" p
    LEFT JOIN (SELECT "productId", SUM("onHand") AS "onHand" FROM "StockLevel" GROUP BY "productId") o ON o."productId" = p.id
    WHERE (p."stockAvailable" <> COALESCE(o."onHand", 0) - p."stockCommitted" OR p."stockInTransit" <> 0) ${only}
    ORDER BY p.id`
  const crowded = await db.$queryRaw<{ productId: string; sku: string; warehouse: string; units: number; onHand: number }[]>`
    SELECT p.id AS "productId", p.sku, w.name AS warehouse, COUNT(*)::int AS units, COALESCE(MAX(l."onHand"), 0)::int AS "onHand"
    FROM "SerialItem" s
    JOIN "Product" p ON p.id = s."productId"
    JOIN "Warehouse" w ON w.id = s."warehouseId"
    LEFT JOIN "StockLevel" l ON l."productId" = s."productId" AND l."warehouseId" = s."warehouseId"
    WHERE NOT s."isDeleted" ${only}
    GROUP BY p.id, p.sku, w.name
    HAVING COUNT(*) > COALESCE(MAX(l."onHand"), 0)
    ORDER BY p.id, w.name`
  return [
    ...figures.map(({ productId, sku, available, committed, inTransit, onHand }) => ({
      productId,
      sku,
      problem:
        inTransit !== 0
          ? `${inTransit} in transit, but there are no stock transfers yet`
          : `${available} available, but ${onHand} on hand − ${committed} committed = ${onHand - committed}`,
    })),
    ...crowded.map(({ productId, sku, warehouse, units, onHand }) => ({
      productId,
      sku,
      problem: `${units} units in ${warehouse}, but only ${onHand} on hand there`,
    })),
  ]
}
