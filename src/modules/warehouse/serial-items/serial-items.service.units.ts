import type { Prisma, SerialItemStatus } from "#generated/prisma/client.js"
import type { db } from "#core/db.js"
import { BadRequestError } from "#http/errors.js"
import type { Actor } from "#security/auth.plugin.js"
import {
  NoStockWithoutSerialError,
  SerialItemsHeldForRepairError,
  SerialsNeededError,
  SerialItemsNotAvailableError,
  SerialItemsPickedError,
  SerialNumbersTakenError,
} from "./serial-items.errors.js"
import type { UnitInput } from "./serial-items.schema.js"

// Every rule about units that documents use (docs/plans/serial-numbers.md §C). GRNs, invoices, repairs and stock
// adjustments call these, inside their own transaction; none of them writes SerialItem or SerialItemMovement itself.
//
// Stock is counted in quantities per warehouse (modules/warehouse/stock). A unit is a record of one serial number and never moves
// stock: the caller moves stock and units together. A unit is with the company while its warehouseId is set (in stock,
// or sold and not yet issued); warehouseId is where it was last received or scanned, information only.
//
// The one rule: goods may go without a unit (a quantity, or a line not scanned) only out of the stock that has no serial
// number (stockWithoutSerial), so a unit with a serial is never left behind with no stock to sell it from.
// Locks: products before units, as the stock module and every document take them.

type Tx = Prisma.TransactionClient
type Reader = Tx | typeof db

/** The unit whose serial, or one of whose accessories' serials, is `code` (any case); null when there is none. */
export async function findUnitId(tx: Tx, code: string) {
  const key = code.toUpperCase()
  const [found] = await tx.$queryRaw<{ id: number }[]>`
    SELECT s.id FROM "SerialItem" s WHERE NOT s."isDeleted" AND upper(s."serialNumber") = ${key}
    UNION
    SELECT a."serialItemId" FROM "SerialItemAccessory" a WHERE NOT a."isDeleted" AND upper(a."serialNumber") = ${key}
    LIMIT 1`
  return found?.id ?? null
}

/** Locks units by id, in id order, so two writers never wait on each other in a circle. */
export async function lockUnitRows(tx: Tx, ids: readonly number[]) {
  if (ids.length === 0) return
  const sorted = [...ids].toSorted((a, b) => a - b)
  await tx.$queryRaw`SELECT id FROM "SerialItem" WHERE id = ANY(${sorted}::int[]) ORDER BY id FOR UPDATE`
}

/**
 * How much of a product's stock can still go without a serial number: its stock not yet committed (on hand in every
 * warehouse plus in transit, less committed), less its units in stock that a repair doesn't hold (a held unit's
 * quantity is already committed). Counted over all warehouses: a unit's warehouse isn't reliable, as transfers move
 * quantities only. Below 0 only for data from before this rule.
 */
export async function stockWithoutSerial(reader: Reader, productId: string) {
  const [onHand, product, unitsInStock] = await Promise.all([
    reader.stockLevel.aggregate({ where: { productId }, _sum: { onHand: true } }),
    reader.product.findUniqueOrThrow({ where: { id: productId }, select: { stockInTransit: true, stockCommitted: true } }),
    reader.serialItem.count({
      where: { productId, status: "inStock", isDeleted: false, repairPicks: { none: { releasedAt: null, isDeleted: false } } },
    }),
  ])
  return (onHand._sum.onHand ?? 0) + product.stockInTransit - product.stockCommitted - unitsInStock
}

/**
 * Called once `quantity` of a product has been committed or taken out without a unit (a quantity adjustment, an
 * invoice or repair line not fully scanned). Refused (409 SERIALS_NEEDED) when that took more than the stock without a
 * serial number: the rest must go by their serials. The caller has locked the product.
 */
export async function assertStockWithoutSerialCovers(tx: Tx, productId: string, quantity: number) {
  if (quantity <= 0) return
  const left = await stockWithoutSerial(tx, productId)
  if (left >= 0) return
  const { sku } = await tx.product.findUniqueOrThrow({ where: { id: productId }, select: { sku: true } })
  throw new SerialsNeededError(sku, Math.min(quantity, -left))
}

/**
 * Gives serial numbers to units of stock the company already has (a GRN, a stock adjustment, or a serial first scanned
 * at a sale or repair): each becomes a unit in stock, last seen in `warehouseId`, with its accessories and a movement.
 * Refused when the product has fewer units without a serial than this (409 NO_STOCK_WITHOUT_SERIAL), or a serial is
 * already used or repeated (409 SERIAL_NUMBERS_TAKEN). Moves no stock.
 */
export async function registerUnits(
  tx: Tx,
  productId: string,
  units: readonly UnitInput[],
  origin: { warehouseId: number; goodsReceivedNoteDeliveryId?: number | null; remarks: string },
  actor: Actor,
) {
  await tx.$executeRaw`SELECT 1 FROM "Product" WHERE id = ${productId} FOR UPDATE`
  const withoutSerial = await stockWithoutSerial(tx, productId)
  if (units.length > withoutSerial) {
    const { sku } = await tx.product.findUniqueOrThrow({ where: { id: productId }, select: { sku: true } })
    throw new NoStockWithoutSerialError(sku, Math.max(withoutSerial, 0))
  }
  await assertSerialsFree(tx, units.flatMap((unit) => [unit.serialNumber, ...unit.accessories.map((accessory) => accessory.serialNumber)]))
  await assertActiveAccessories(tx, units.flatMap((unit) => unit.accessories))

  const goodsReceivedNoteDeliveryId = origin.goodsReceivedNoteDeliveryId ?? null
  const created = await tx.serialItem.createManyAndReturn({
    data: units.map(({ serialNumber, palletNumber }) => ({
      productId,
      serialNumber,
      palletNumber,
      warehouseId: origin.warehouseId,
      goodsReceivedNoteDeliveryId,
      createdBy: actor.id,
    })),
    select: { id: true, serialNumber: true },
  })
  await tx.serialItemMovement.createMany({
    data: created.map((unit) => ({
      serialItemId: unit.id,
      toStatus: "inStock" as const,
      goodsReceivedNoteDeliveryId,
      remarks: origin.remarks,
      createdBy: actor.id,
    })),
  })
  const idOf = new Map(created.map((unit) => [unit.serialNumber.toUpperCase(), unit.id]))
  await tx.serialItemAccessory.createMany({
    data: units.flatMap((unit) =>
      unit.accessories.map((accessory) => ({ serialItemId: idOf.get(unit.serialNumber.toUpperCase())!, ...accessory, createdBy: actor.id })),
    ),
  })
  return created
}

/**
 * Moves locked units to another status, each with a movement. `invoiceId` is the invoice the move is about: every
 * movement records it, and a unit keeps it only while sold (CHECK "SerialItem_invoice_check"). `warehouseId` is where the
 * unit now is, or null once it has left the company; left out, the unit stays where it is.
 */
export async function moveUnits(
  tx: Tx,
  ids: readonly number[],
  move: { to: SerialItemStatus; warehouseId?: number | null; invoiceId?: number | null; remarks: string },
  actor: Actor,
) {
  if (ids.length === 0) return
  const invoiceId = move.invoiceId ?? null
  const units = await tx.serialItem.findMany({ where: { id: { in: [...ids] } }, select: { id: true, status: true } })
  await tx.serialItem.updateMany({
    where: { id: { in: [...ids] } },
    data: {
      status: move.to,
      ...(move.warehouseId !== undefined && { warehouseId: move.warehouseId }),
      invoiceId: move.to === "sold" ? invoiceId : null,
      modifiedBy: actor.id,
      modifiedAt: new Date(),
    },
  })
  await tx.serialItemMovement.createMany({
    data: units.map((unit) => ({
      serialItemId: unit.id,
      fromStatus: unit.status,
      toStatus: move.to,
      invoiceId,
      remarks: move.remarks,
      createdBy: actor.id,
    })),
  })
}

/** Records the warehouse units were just scanned in as where they are (no movement: their status doesn't change). */
export async function recordWarehouseOfUnits(tx: Tx, ids: readonly number[], warehouseId: number, actor: Actor) {
  if (ids.length === 0) return
  await tx.serialItem.updateMany({ where: { id: { in: [...ids] } }, data: { warehouseId, modifiedBy: actor.id, modifiedAt: new Date() } })
}

/** A sold unit leaves the company with its delivery note (no movement: it stays sold on its invoice). */
export async function unitsLeftTheCompany(tx: Tx, invoiceId: number, actor: Actor) {
  await tx.serialItem.updateMany({
    where: { invoiceId, status: "sold", isDeleted: false },
    data: { warehouseId: null, modifiedBy: actor.id, modifiedAt: new Date() },
  })
}

/**
 * Locks one unit and moves it from `from` to `to` with a movement on `invoiceId`, only while it is still in `from`
 * (else nothing changes, e.g. it was imported in another status). Unlike moveUnits it keeps the unit's invoiceId and
 * warehouse: a warranty claim's faulty unit keeps the invoice it was sold on when it is replaced.
 */
export async function moveUnitIfStill(
  tx: Tx,
  id: number,
  move: { from: SerialItemStatus; to: SerialItemStatus; invoiceId: number; remarks: string },
  actor: Actor,
) {
  await tx.$queryRaw`SELECT id FROM "SerialItem" WHERE id = ${id} FOR UPDATE`
  const { count } = await tx.serialItem.updateMany({
    where: { id, status: move.from },
    data: { status: move.to, modifiedBy: actor.id, modifiedAt: new Date() },
  })
  if (count === 0) return
  await tx.serialItemMovement.create({
    data: { serialItemId: id, fromStatus: move.from, toStatus: move.to, invoiceId: move.invoiceId, remarks: move.remarks, createdBy: actor.id },
  })
}

/**
 * Takes units of a product out of the company by a stock adjustment (→ removed), each with a movement. Refuses units
 * that aren't this product's and in stock, or are kept for a draft invoice or a repair. The stock is the caller's to move.
 */
export async function removeUnits(tx: Tx, productId: string, serialItemIds: readonly number[], remarks: string, actor: Actor) {
  const ids = [...new Set(serialItemIds)]
  if (ids.length !== serialItemIds.length) throw new BadRequestError("A unit is listed twice")
  await lockUnitRows(tx, ids)
  await assertUnitsFree(tx, productId, ids)
  await moveUnits(tx, ids, { to: "removed", warehouseId: null, remarks }, actor)
}

/**
 * Checks units are this product's, in stock, and not kept for a draft invoice (docs/plans/serial-numbers.md §3.5) or
 * a repair (docs/plans/after-sales.md D21). The caller has locked them.
 */
async function assertUnitsFree(tx: Tx, productId: string, ids: readonly number[]) {
  const units = await tx.serialItem.findMany({
    where: { id: { in: [...ids] }, isDeleted: false },
    select: { id: true, serialNumber: true, productId: true, status: true },
  })
  const unavailable = ids.filter((id) => {
    const unit = units.find((row) => row.id === id)
    return !unit || unit.productId !== productId || unit.status !== "inStock"
  })
  if (unavailable.length > 0) {
    throw new SerialItemsNotAvailableError(unavailable.map((id) => units.find((unit) => unit.id === id)?.serialNumber ?? `#${id}`))
  }
  const picks = await tx.invoiceSerialItem.findMany({
    where: { serialItemId: { in: [...ids] }, releasedAt: null, isDeleted: false },
    select: { serialItem: { select: { serialNumber: true } }, invoice: { select: { draftNumber: true, invoiceNumber: true } } },
  })
  if (picks.length > 0) {
    throw new SerialItemsPickedError(
      picks.map((pick) => ({ serialNumber: pick.serialItem.serialNumber, invoice: pick.invoice.invoiceNumber ?? pick.invoice.draftNumber })),
    )
  }
  const holds = await tx.repairSerialItem.findMany({
    where: { serialItemId: { in: [...ids] }, releasedAt: null, isDeleted: false },
    select: { serialItem: { select: { serialNumber: true } }, repair: { select: { repairNumber: true } } },
  })
  if (holds.length > 0) {
    throw new SerialItemsHeldForRepairError(holds.map((hold) => ({ serialNumber: hold.serialItem.serialNumber, repair: hold.repair.repairNumber })))
  }
}

// ─── Serial numbers are unique across units and accessories, ignoring case, and aren't a pallet number ───

/**
 * Serials (upper case) already used by a unit or an accessory, or as a pallet number (a scan of it would find the
 * pallet), with a unit they belong to.
 */
export async function usedSerials(reader: Reader, serialNumbers: readonly string[], except?: { serialItemId: number }) {
  const keys = [...new Set(serialNumbers.map((serial) => serial.toUpperCase()))]
  const used = new Map<string, { serialItemId: number; sku: string }>()
  if (keys.length === 0) return used
  const rows = await reader.$queryRaw<{ key: string; serialItemId: number; sku: string }[]>`
    SELECT upper(s."serialNumber") AS key, s.id AS "serialItemId", p.sku
    FROM "SerialItem" s JOIN "Product" p ON p.id = s."productId"
    WHERE upper(s."serialNumber") = ANY(${keys}::text[]) AND NOT s."isDeleted"
    UNION ALL
    SELECT upper(a."serialNumber"), s.id, p.sku
    FROM "SerialItemAccessory" a JOIN "SerialItem" s ON s.id = a."serialItemId" JOIN "Product" p ON p.id = s."productId"
    WHERE upper(a."serialNumber") = ANY(${keys}::text[]) AND NOT a."isDeleted"
    UNION ALL
    SELECT upper(s."palletNumber"), s.id, p.sku
    FROM "SerialItem" s JOIN "Product" p ON p.id = s."productId"
    WHERE upper(s."palletNumber") = ANY(${keys}::text[]) AND NOT s."isDeleted"`
  for (const row of rows) {
    // A unit's own serials don't count against a correction of that unit.
    if (row.serialItemId !== except?.serialItemId) used.set(row.key, { serialItemId: row.serialItemId, sku: row.sku })
  }
  return used
}

/** Advisory lock namespace (pg_advisory_xact_lock's first key) for serial numbers. */
const SERIAL_LOCK = 1

export async function assertSerialsFree(tx: Tx, serialNumbers: readonly string[], except?: { serialItemId: number }) {
  // No index spans units and accessory serials, so the check below and the insert after it are made safe by a lock per
  // serial (upper case, in sorted order so two writers can't deadlock) held until the transaction ends: a concurrent
  // write of the same serial waits, then sees this one's rows.
  const keys = [...new Set(serialNumbers.map((serial) => serial.toUpperCase()))].toSorted()
  if (keys.length > 0) {
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(${SERIAL_LOCK}::int, hashtext(key))
      FROM unnest(${keys}::text[]) WITH ORDINALITY AS serial(key, n) ORDER BY n`
  }
  const used = await usedSerials(tx, serialNumbers, except)
  const seen = new Set<string>()
  const taken = serialNumbers.filter((serial) => {
    const key = serial.toUpperCase()
    const repeated = seen.has(key)
    seen.add(key)
    return repeated || used.has(key)
  })
  if (taken.length > 0) throw new SerialNumbersTakenError([...new Set(taken)])
}

export async function assertActiveAccessories(tx: Tx, accessories: readonly { accessoryId: string }[]) {
  const ids = [...new Set(accessories.map((accessory) => accessory.accessoryId))]
  if (ids.length === 0) return
  const active = await tx.accessory.findMany({ where: { id: { in: ids }, isDeleted: false }, select: { id: true } })
  const missing = ids.filter((id) => !active.some((accessory) => accessory.id === id))
  if (missing.length > 0) throw new BadRequestError(`Accessories don't exist or are deleted: ${missing.join(", ")}`)
}
