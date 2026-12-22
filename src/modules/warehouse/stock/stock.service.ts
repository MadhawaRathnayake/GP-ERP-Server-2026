import { Prisma, type StockMovementKind } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { NotFoundError } from "#http/errors.js"
import { paginate } from "#http/pagination.js"
import type { Actor } from "#security/auth.plugin.js"
import { NotEnoughStockError, type StockShortfall } from "./stock.errors.js"
import type { ListStockMovementsQuery } from "./stock.schema.js"

// The stock model (docs/plans/warehouses.md §3). Each product has available stock (can still be sold), committed
// stock (sold on a finalized invoice, not yet issued) and stock in transit (sent on a stock transfer, not yet
// received); per warehouse, StockLevel.onHand is what is physically on its shelves and StockLevel.reserved what of it
// is on stock transfers, not yet sent. Every change goes through one of the movement functions below, which change
// those figures together and write a StockMovement, so the rule
//   available = Σ on hand − committed − Σ reserved
// always holds (checkStock reports any product that breaks it). No other module writes these columns.

/**
 * On hand (and reserved) per warehouse, as a product query's `stockLevels` relation: only the warehouses holding some,
 * in id order. Pass the result through withStockOnHand to give it the API's name.
 */
export const stockLevelsOnHand = {
  where: { onHand: { gt: 0 } },
  select: { warehouseId: true, onHand: true, reserved: true },
  orderBy: { warehouseId: "asc" },
} satisfies Prisma.Product$stockLevelsArgs

/** A product read with `stockLevels: stockLevelsOnHand`, with them as `stockOnHand` (modules/warehouse/stock/stock.schema.ts). */
export function withStockOnHand<T extends { stockLevels: { warehouseId: number; onHand: number; reserved: number }[] }>({ stockLevels, ...product }: T) {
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
          stockTransferId: true,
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

/** What the movements of one change share: the reason, and the source document (an invoice, a GRN or a stock transfer) with its number. */
export type StockMovementSource = Pick<
  Prisma.StockMovementUncheckedCreateInput,
  "remarks" | "reference" | "invoiceId" | "goodsReceivedNoteId" | "stockTransferId"
>

type Tx = Prisma.TransactionClient

/**
 * Locks the products' rows up front, in id order, before a change that moves them in several steps (per warehouse, or
 * per invoice): each movement locks only its own products, so two documents moving the same products could otherwise
 * lock them in opposite orders and deadlock.
 */
export async function lockProducts(tx: Tx, productIds: readonly string[]) {
  const ids = [...new Set(productIds)].toSorted()
  if (ids.length > 0) await tx.$queryRaw`SELECT id FROM "Product" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`
}

/** Goods arrived in a warehouse (a GRN delivery or its serials): on hand and available go up. */
export const receive = (tx: Tx, warehouseId: number, changes: readonly StockChange[], source: StockMovementSource, actor: Actor) =>
  move(tx, "received", warehouseId, changes, source, actor)

/**
 * A GRN delivery already in stock is edited down or moved to another warehouse: on hand and available go down, recorded
 * as an adjustment on the GRN (the GRN's own checks ran first: the goods are still free there).
 */
export const takeBackReceived = (tx: Tx, warehouseId: number, changes: readonly StockChange[], source: StockMovementSource, actor: Actor) =>
  move(tx, "adjusted", warehouseId, changes.map((change) => ({ ...change, quantity: -change.quantity })), source, actor)

/** An invoice is finalized, or a part is added to a repair: no longer available, but still on the shelf until issued. */
export const commit = (tx: Tx, changes: readonly StockChange[], source: StockMovementSource, actor: Actor) =>
  move(tx, "committed", null, changes, source, actor)

/** A finalized invoice is cancelled before its delivery note was issued, or a repair's part is taken off: available again. */
export const release = (tx: Tx, changes: readonly StockChange[], source: StockMovementSource, actor: Actor) =>
  move(tx, "released", null, changes, source, actor)

/** A delivery note is issued, or a repair completed: the committed goods leave the warehouse. */
export const issue = (tx: Tx, warehouseId: number, changes: readonly StockChange[], source: StockMovementSource, actor: Actor) =>
  move(tx, "issued", warehouseId, changes, source, actor)

/** A finalized invoice is cancelled after its delivery note was issued: the goods come back into that warehouse. */
export const returnIssued = (tx: Tx, warehouseId: number, changes: readonly StockChange[], source: StockMovementSource, actor: Actor) =>
  move(tx, "returned", warehouseId, changes, source, actor)

/** A completed repair is reopened or cancelled: the parts it used come back into that warehouse, still held for it. */
export const unissue = (tx: Tx, warehouseId: number, changes: readonly StockChange[], source: StockMovementSource, actor: Actor) =>
  move(tx, "unissued", warehouseId, changes, source, actor)

/** A stock adjustment: a signed quantity added to on hand in the warehouse, and to available. */
export const adjust = (tx: Tx, warehouseId: number, changes: readonly StockChange[], source: StockMovementSource, actor: Actor) =>
  move(tx, "adjusted", warehouseId, changes, source, actor)

/** Stock moved over from the old system (scripts/import-old-*.ts): on hand and available go up, with no user and no document. */
export const importStock = (tx: Tx, warehouseId: number, changes: readonly StockChange[], source: StockMovementSource) =>
  move(tx, "imported", warehouseId, changes, source, null)

/** A stock transfer is made, edited up or resubmitted: its goods are reserved in the source and no longer available. */
export const reserve = (tx: Tx, warehouseId: number, changes: readonly StockChange[], source: StockMovementSource, actor: Actor) =>
  move(tx, "reserved", warehouseId, changes, source, actor)

/** A stock transfer is edited down, rejected or cancelled: its reserved goods are available again. */
export const unreserve = (tx: Tx, warehouseId: number, changes: readonly StockChange[], source: StockMovementSource, actor: Actor) =>
  move(tx, "unreserved", warehouseId, changes, source, actor)

/** A transfer line that moves an invoice's stock is made: committed goods become reserved in the source (available unchanged). */
export const reserveForInvoice = (tx: Tx, warehouseId: number, changes: readonly StockChange[], source: StockMovementSource, actor: Actor) =>
  move(tx, "reservedForInvoice", warehouseId, changes, source, actor)

/** That line is edited down, rejected or cancelled: its reserved goods are committed to the invoice again. */
export const unreserveForInvoice = (tx: Tx, warehouseId: number, changes: readonly StockChange[], source: StockMovementSource, actor: Actor) =>
  move(tx, "unreservedForInvoice", warehouseId, changes, source, actor)

/** A stock transfer shipment: reserved goods leave the source and are in transit. */
export const send = (tx: Tx, warehouseId: number, changes: readonly StockChange[], source: StockMovementSource, actor: Actor) =>
  move(tx, "sent", warehouseId, changes, source, actor)

/** A stock transfer receipt: goods in transit arrive in the destination and are available there. */
export const receiveTransfer = (tx: Tx, warehouseId: number, changes: readonly StockChange[], source: StockMovementSource, actor: Actor) =>
  move(tx, "transferReceived", warehouseId, changes, source, actor)

/** A receipt of a line that moves an invoice's stock: the goods arrive in the destination, committed to the invoice again. */
export const receiveForInvoice = (tx: Tx, warehouseId: number, changes: readonly StockChange[], source: StockMovementSource, actor: Actor) =>
  move(tx, "receivedForInvoice", warehouseId, changes, source, actor)

type Figures = { available: number; committed: number; inTransit: number; onHand: number; reserved: number }

const none: Figures = { available: 0, committed: 0, inTransit: 0, onHand: 0, reserved: 0 }

/** What one unit of each kind does to the figures (docs/plans/warehouses.md §3). */
const effects: Record<StockMovementKind, Figures> = {
  received: { ...none, available: 1, onHand: 1 },
  committed: { ...none, available: -1, committed: 1 },
  released: { ...none, available: 1, committed: -1 },
  issued: { ...none, committed: -1, onHand: -1 },
  returned: { ...none, available: 1, onHand: 1 },
  adjusted: { ...none, available: 1, onHand: 1 },
  imported: { ...none, available: 1, onHand: 1 },
  reserved: { ...none, available: -1, reserved: 1 },
  unreserved: { ...none, available: 1, reserved: -1 },
  reservedForInvoice: { ...none, committed: -1, reserved: 1 },
  unreservedForInvoice: { ...none, committed: 1, reserved: -1 },
  sent: { ...none, onHand: -1, reserved: -1, inTransit: 1 },
  transferReceived: { ...none, available: 1, onHand: 1, inTransit: -1 },
  receivedForInvoice: { ...none, committed: 1, onHand: 1, inTransit: -1 },
  unissued: { ...none, committed: 1, onHand: 1 },
}

/**
 * The figure a movement's quantity and balanceAfter are about: on hand in its warehouse when it changes, else
 * available, else reserved in its warehouse (moving an invoice's stock onto or off a transfer).
 */
function shownFigure(effect: Figures): "onHand" | "available" | "reserved" {
  return effect.onHand !== 0 ? "onHand" : effect.available !== 0 ? "available" : "reserved"
}

/**
 * Applies one kind of movement to each product, in the caller's transaction, and records a StockMovement each.
 * Products are locked in id order (the order invoices and GRNs lock them in, so two documents can't deadlock), then
 * every figure is checked: if any would go below zero, or on hand in the warehouse below what is reserved there, nothing
 * is changed (409 NOT_ENOUGH_STOCK). So no movement takes stock that is on a transfer. Zero quantities are skipped.
 */
async function move(
  tx: Tx,
  kind: keyof typeof effects,
  warehouseId: number | null,
  changes: readonly StockChange[],
  source: StockMovementSource,
  actor: Actor | null, // null: an import from the old system, made by no user
) {
  const moved = changes.filter((change) => change.quantity !== 0)
  if (moved.length === 0) return
  if (kind !== "adjusted" && moved.some((change) => change.quantity < 0)) throw new Error(`A ${kind} movement takes positive quantities`)
  const ids = [...new Set(moved.map((change) => change.productId))]
  if (ids.length !== moved.length) throw new Error("A product is listed twice in one stock movement")

  const products = await tx.$queryRaw<{ id: string; sku: string; stockAvailable: number; stockCommitted: number; stockInTransit: number }[]>`
    SELECT id, sku, "stockAvailable", "stockCommitted", "stockInTransit" FROM "Product"
    WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`
  const missing = ids.find((id) => !products.some((product) => product.id === id))
  if (missing) throw new NotFoundError("Product", missing)
  const levels =
    warehouseId === null
      ? []
      : await tx.stockLevel.findMany({ where: { warehouseId, productId: { in: ids } }, select: { productId: true, onHand: true, reserved: true } })
  const warehouse = warehouseId === null ? null : await tx.warehouse.findUniqueOrThrow({ where: { id: warehouseId }, select: { name: true } })
  const where = warehouse?.name ?? "no warehouse"

  const effect = effects[kind]
  const shortfalls: StockShortfall[] = []
  const planned = products.map((product) => {
    const { quantity } = moved.find((change) => change.productId === product.id)!
    const level = levels.find((row) => row.productId === product.id)
    const before: Figures = {
      available: product.stockAvailable,
      committed: product.stockCommitted,
      inTransit: product.stockInTransit,
      onHand: level?.onHand ?? 0,
      reserved: level?.reserved ?? 0,
    }
    const delta: Figures = {
      available: effect.available * quantity,
      committed: effect.committed * quantity,
      inTransit: effect.inTransit * quantity,
      onHand: effect.onHand * quantity,
      reserved: effect.reserved * quantity,
    }
    // Free = on hand − reserved: what may leave the warehouse or be reserved, so reserved goods never go elsewhere.
    const figures = [
      { name: "available", before: before.available, delta: delta.available },
      { name: "committed", before: before.committed, delta: delta.committed },
      { name: "in transit", before: before.inTransit, delta: delta.inTransit },
      { name: `reserved in ${where}`, before: before.reserved, delta: delta.reserved },
      { name: `free in ${where} (on hand − reserved)`, before: before.onHand - before.reserved, delta: delta.onHand - delta.reserved },
    ]
    for (const figure of figures) {
      if (figure.before + figure.delta < 0) {
        shortfalls.push({ productId: product.id, sku: product.sku, figure: figure.name, has: figure.before, needed: -figure.delta })
      }
    }
    return { productId: product.id, before, delta, hasLevel: level !== undefined }
  })
  if (shortfalls.length > 0) throw new NotEnoughStockError(shortfalls)

  const now = new Date()
  const movements: Prisma.StockMovementCreateManyInput[] = []
  const shown = shownFigure(effect)
  for (const { productId, before, delta, hasLevel } of planned) {
    // The warehouse first, then the product: changing the product's figures sends the live stock event (migration
    // 20261204190000_stock_transfers), which reads on hand and reserved per warehouse as they are at that moment.
    // Not an upsert: Postgres checks StockLevel's CHECKs on the row an INSERT … ON CONFLICT would insert, so taking
    // stock out of an existing row would fail. A new row only ever receives (a shortfall was refused above).
    if (warehouseId !== null && hasLevel) {
      await tx.stockLevel.update({
        where: { productId_warehouseId: { productId, warehouseId } },
        data: { onHand: { increment: delta.onHand }, reserved: { increment: delta.reserved }, modifiedBy: actor?.id ?? null, modifiedAt: now },
      })
    } else if (warehouseId !== null) {
      await tx.stockLevel.create({ data: { productId, warehouseId, onHand: delta.onHand, createdBy: actor?.id ?? null } })
    }
    // Every kind changes at least one of these, so the stock version and the live event always follow.
    await tx.product.update({
      where: { id: productId },
      data: {
        stockAvailable: { increment: delta.available },
        stockCommitted: { increment: delta.committed },
        stockInTransit: { increment: delta.inTransit },
      },
    })
    movements.push({ ...source, kind, warehouseId, productId, quantity: delta[shown], balanceAfter: before[shown] + delta[shown], createdBy: actor?.id ?? null })
  }
  await tx.stockMovement.createMany({ data: movements })
}

export interface StockProblem {
  productId: string
  sku: string
  problem: string
}

/**
 * The products whose figures break the rule of the stock model (§3): available isn't on hand − committed − reserved,
 * in transit isn't what open transfer lines have sent and not received, or more units are recorded with the company than
 * its stock. Empty when stock is right. `productIds` limits the check to those products.
 */
export async function checkStock(productIds?: readonly string[]): Promise<StockProblem[]> {
  const only = productIds?.length ? Prisma.sql`AND p.id IN (${Prisma.join(productIds)})` : Prisma.empty
  const figures = await db.$queryRaw<
    { productId: string; sku: string; available: number; committed: number; inTransit: number; onHand: number; reserved: number; travelling: number }[]
  >`
    SELECT p.id AS "productId", p.sku, p."stockAvailable" AS available, p."stockCommitted" AS committed,
           p."stockInTransit" AS "inTransit", COALESCE(o."onHand", 0)::int AS "onHand", COALESCE(o.reserved, 0)::int AS reserved,
           COALESCE(t.travelling, 0)::int AS travelling
    FROM "Product" p
    LEFT JOIN (SELECT "productId", SUM("onHand") AS "onHand", SUM(reserved) AS reserved FROM "StockLevel" GROUP BY "productId") o
      ON o."productId" = p.id
    LEFT JOIN (
      SELECT "productId", SUM("sentQuantity" - "receivedQuantity") AS travelling FROM "StockTransferItem" WHERE NOT "isDeleted" GROUP BY "productId"
    ) t ON t."productId" = p.id
    WHERE (p."stockAvailable" <> COALESCE(o."onHand", 0) - p."stockCommitted" - COALESCE(o.reserved, 0)
       OR p."stockInTransit" <> COALESCE(t.travelling, 0)) ${only}
    ORDER BY p.id`
  // A product can't have more units with the company than stock (on hand anywhere and in transit): units carry no
  // reliable warehouse, so this is counted per product (docs/plans/serial-numbers.md §C).
  const crowded = await db.$queryRaw<{ productId: string; sku: string; units: number; stock: number }[]>`
    SELECT p.id AS "productId", p.sku, u.units::int AS units, (COALESCE(o."onHand", 0) + p."stockInTransit")::int AS stock
    FROM "Product" p
    JOIN (SELECT "productId", COUNT(*) AS units FROM "SerialItem" WHERE "warehouseId" IS NOT NULL AND NOT "isDeleted" GROUP BY "productId") u
      ON u."productId" = p.id
    LEFT JOIN (SELECT "productId", SUM("onHand") AS "onHand" FROM "StockLevel" GROUP BY "productId") o ON o."productId" = p.id
    WHERE u.units > COALESCE(o."onHand", 0) + p."stockInTransit" ${only}
    ORDER BY p.id`
  return [
    ...figures.map(({ productId, sku, available, committed, inTransit, onHand, reserved, travelling }) => ({
      productId,
      sku,
      problem:
        inTransit !== travelling
          ? `${inTransit} in transit, but stock transfers have ${travelling} sent and not received`
          : `${available} available, but ${onHand} on hand − ${committed} committed − ${reserved} reserved = ${onHand - committed - reserved}`,
    })),
    ...crowded.map(({ productId, sku, units, stock }) => ({
      productId,
      sku,
      problem: `${units} units recorded with the company, but only ${stock} in stock (on hand and in transit)`,
    })),
  ]
}
