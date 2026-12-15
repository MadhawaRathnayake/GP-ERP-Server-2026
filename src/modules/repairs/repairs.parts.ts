import { Prisma } from "#generated/prisma/client.js"
import type { Actor } from "#security/auth.plugin.js"
import { SerialNotAvailableError, SerialNotFoundError, SerialsMissingError } from "#modules/invoices/invoices.errors.js"
import { SerialItemsNotAvailableError } from "#modules/serial-items/serial-items.errors.js"
import {
  assertStockWithoutSerialCovers,
  findUnitId,
  lockUnitRows,
  moveUnits,
  registerUnits,
  recordWarehouseOfUnits,
} from "#modules/serial-items/serial-items.units.js"
import { commit, issue, release, unissue, type StockChange } from "#modules/stock/stock.service.js"
import { pickedWarehouse } from "#modules/warehouses/warehouses.service.js"
import { missingSerials } from "./repairs.rules.js"

// The stock and the units of a repair's spare parts (docs/plans/after-sales.md D19–D21, docs/plans/serial-numbers.md
// §C). A part added is held (committed: still on the shelf, no longer available); completing the repair uses it (issued
// from its warehouse); reopening or cancelling a completed repair brings it back, held again (unissued); taking it off
// or cancelling gives it back (released). Units are scanned for parts (RepairSerialItem, a "pick"): a serial-tracked
// part needs one for each before Complete, a quantity-tracked part may have some. A serial the system doesn't know is
// registered when the scan names its product (the technician scanned it twice). A picked unit is held for the repair
// while in stock and becomes usedForRepair on Complete. Every function runs inside the caller's transaction, after it
// has locked the repair's note and the repair (repair-received-notes.service.ts, repairs.service.ts); products are
// locked before units, as invoices and stock adjustments do.

type Tx = Prisma.TransactionClient

/** A pick that still holds its unit. */
export const livePick = { releasedAt: null, isDeleted: false } as const

/** The repair these functions work on: its id, and its number for the stock movements. */
export interface RepairRef {
  id: number
  repairNumber: string
}

/** The repair's live parts, in display order. */
export function repairParts(tx: Tx, repairId: number) {
  return tx.repairPart.findMany({
    where: { repairId, isDeleted: false },
    orderBy: { lineNo: "asc" },
    select: {
      productId: true,
      warehouseId: true,
      quantity: true,
      trackingType: true,
      product: { select: { sku: true } },
      warehouse: { select: { name: true } },
    },
  })
}

/** Parts added or increased: held for the repair. */
export const holdParts = (tx: Tx, repair: RepairRef, changes: readonly StockChange[], remarks: string, actor: Actor) =>
  commit(tx, changes, { reference: repair.repairNumber, remarks }, actor)

/** Parts taken off or decreased, or the repair cancelled: available again. */
export const releaseParts = (tx: Tx, repair: RepairRef, changes: readonly StockChange[], remarks: string, actor: Actor) =>
  release(tx, changes, { reference: repair.repairNumber, remarks }, actor)

/** Takes the repair's scanned units off it: all of them, or only those of these products. */
export function releasePicks(tx: Tx, repairId: number, actor: Actor, productIds?: readonly string[]) {
  const now = new Date()
  return tx.repairSerialItem.updateMany({
    where: { repairId, ...livePick, ...(productIds && { productId: { in: [...productIds] } }) },
    data: { releasedAt: now, modifiedBy: actor.id, modifiedAt: now },
  })
}

/**
 * Complete: every serial-tracked part needs a unit scanned for each (409 SERIALS_MISSING); the parts leave the
 * warehouses they come from, and every scanned unit becomes usedForRepair, each with a movement. What was used without a
 * unit must have come out of the stock without a serial number (409 SERIALS_NEEDED).
 */
export async function useParts(tx: Tx, repair: RepairRef, actor: Actor) {
  const parts = await repairParts(tx, repair.id)
  const picks = await tx.repairSerialItem.findMany({ where: { repairId: repair.id, ...livePick }, select: { productId: true, serialItemId: true } })
  const missing = missingSerials(parts, picks)
  if (missing.length > 0) throw new SerialsMissingError(missing)

  await lockProducts(tx, parts)
  for (const [warehouseId, changes] of byWarehouse(parts)) {
    await issue(tx, warehouseId, changes, { reference: repair.repairNumber, remarks: "Used on the repair" }, actor)
  }
  const ids = picks.map((pick) => pick.serialItemId)
  await lockUnitRows(tx, ids)
  const units = await tx.serialItem.findMany({ where: { id: { in: ids } }, select: { serialNumber: true, status: true } })
  const gone = units.filter((unit) => unit.status !== "inStock")
  if (gone.length > 0) throw new SerialItemsNotAvailableError(gone.map((unit) => unit.serialNumber))
  await moveUnits(tx, ids, { to: "usedForRepair", warehouseId: null, remarks: `Used on ${repair.repairNumber}` }, actor)
  for (const part of parts) {
    const scanned = picks.filter((pick) => pick.productId === part.productId).length
    await assertStockWithoutSerialCovers(tx, part.productId, part.quantity - scanned)
  }
}

/**
 * A completed repair is reopened or cancelled: the parts it used come back into their warehouses, held for it again,
 * and its units come back in stock there, still scanned for it.
 */
export async function returnParts(tx: Tx, repair: RepairRef, remarks: string, actor: Actor) {
  const parts = await repairParts(tx, repair.id)
  await lockProducts(tx, parts)
  for (const [warehouseId, changes] of byWarehouse(parts)) {
    await pickedWarehouse(tx, warehouseId) // 400 when it was deleted since: goods can't come back into it
    await unissue(tx, warehouseId, changes, { reference: repair.repairNumber, remarks }, actor)
  }
  const picks = await tx.repairSerialItem.findMany({ where: { repairId: repair.id, ...livePick }, select: { serialItemId: true } })
  await lockUnitRows(tx, picks.map((pick) => pick.serialItemId))
  const used = await tx.serialItem.findMany({
    where: { id: { in: picks.map((pick) => pick.serialItemId) }, status: "usedForRepair" },
    select: { id: true, productId: true },
  })
  for (const part of parts) {
    const ids = used.filter((unit) => unit.productId === part.productId).map((unit) => unit.id)
    await moveUnits(tx, ids, { to: "inStock", warehouseId: part.warehouseId, remarks: `${remarks} (${repair.repairNumber})` }, actor)
  }
}

/**
 * One scan on a repair in progress: a unit's serial or one of its accessories' serials, or, with `newSerialProductId`,
 * a new serial of that part's product. The unit is held for its part, and recorded as in the part's warehouse.
 */
export async function scanPart(tx: Tx, repair: RepairRef, code: string, newSerialProductId: string | undefined, actor: Actor) {
  const parts = await repairParts(tx, repair.id)
  const unitId = await findUnitId(tx, code)
  if (unitId !== null) return scanKnownUnit(tx, repair, parts, unitId, actor)
  if (newSerialProductId === undefined) throw new SerialNotFoundError(code)
  return scanNewSerial(tx, repair, parts, code, newSerialProductId, actor)
}

type Part = Awaited<ReturnType<typeof repairParts>>[number]

/** Refused with the reason when it can't be held: not a part of this repair, already held, scanned on an invoice, not in stock. */
async function scanKnownUnit(tx: Tx, repair: RepairRef, parts: readonly Part[], unitId: number, actor: Actor) {
  await lockUnitRows(tx, [unitId])
  const unit = await tx.serialItem.findUniqueOrThrow({
    where: { id: unitId },
    select: {
      id: true,
      serialNumber: true,
      productId: true,
      status: true,
      product: { select: { sku: true } },
      repairPicks: { where: livePick, select: { repairId: true, repair: { select: { repairNumber: true } } } },
      invoicePicks: { where: { ...livePick, invoice: { status: "draft" } }, select: { invoice: { select: { draftNumber: true } } } },
    },
  })
  const part = parts.find((line) => line.productId === unit.productId)
  if (!part) throw new SerialNotAvailableError(`${unit.serialNumber} is ${unit.product.sku}, which isn't a part of this repair`)
  const repairPick = unit.repairPicks[0]
  if (repairPick?.repairId === repair.id) throw new SerialNotAvailableError(`${unit.serialNumber} is already scanned`)
  if (repairPick) throw new SerialNotAvailableError(`${unit.serialNumber} is held for repair ${repairPick.repair.repairNumber}`)
  const invoicePick = unit.invoicePicks[0]
  if (invoicePick) throw new SerialNotAvailableError(`${unit.serialNumber} is scanned on invoice ${invoicePick.invoice.draftNumber}`)
  if (unit.status !== "inStock") throw new SerialNotAvailableError(`${unit.serialNumber} isn't in stock`)
  await assertPartHasRoom(tx, repair.id, part)

  await tx.repairSerialItem.create({ data: { repairId: repair.id, productId: unit.productId, serialItemId: unit.id, createdBy: actor.id } })
  await recordWarehouseOfUnits(tx, [unit.id], part.warehouseId, actor)
  return { serialItemId: unit.id, serialNumber: unit.serialNumber, sku: unit.product.sku, isNew: false }
}

/** Registers `code` as a new unit of the part's product (409 NO_STOCK_WITHOUT_SERIAL when all its stock has serials). */
async function scanNewSerial(tx: Tx, repair: RepairRef, parts: readonly Part[], code: string, productId: string, actor: Actor) {
  const part = parts.find((line) => line.productId === productId)
  if (!part) throw new SerialNotAvailableError(`Product ${productId} isn't a part of this repair`)
  await assertPartHasRoom(tx, repair.id, part)

  const [unit] = await registerUnits(
    tx,
    part.productId,
    [{ serialNumber: code, palletNumber: null, accessories: [] }],
    { warehouseId: part.warehouseId, remarks: `New serial scanned on ${repair.repairNumber}` },
    actor,
  )
  await tx.repairSerialItem.create({ data: { repairId: repair.id, productId: part.productId, serialItemId: unit!.id, createdBy: actor.id } })
  return { serialItemId: unit!.id, serialNumber: unit!.serialNumber, sku: part.product.sku, isNew: true }
}

async function assertPartHasRoom(tx: Tx, repairId: number, part: Part) {
  const scanned = await tx.repairSerialItem.count({ where: { repairId, productId: part.productId, ...livePick } })
  if (scanned >= part.quantity) throw new SerialNotAvailableError(`All ${part.quantity} of ${part.product.sku} are scanned`)
}

// ─── Helpers ───

/** The parts' changes per warehouse they come from. */
function byWarehouse(parts: readonly { productId: string; warehouseId: number; quantity: number }[]) {
  const groups = new Map<number, StockChange[]>()
  for (const part of parts) {
    groups.set(part.warehouseId, [...(groups.get(part.warehouseId) ?? []), { productId: part.productId, quantity: part.quantity }])
  }
  return [...groups].toSorted(([a], [b]) => a - b)
}

/**
 * Locks every part's product up front, in id order: each warehouse's stock movement locks only its own, so two repairs
 * moving the same products from different warehouses could otherwise lock them in opposite orders.
 */
export async function lockProducts(tx: Tx, parts: readonly { productId: string }[]) {
  const ids = [...new Set(parts.map((part) => part.productId))].toSorted()
  if (ids.length > 0) await tx.$queryRaw`SELECT id FROM "Product" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`
}
