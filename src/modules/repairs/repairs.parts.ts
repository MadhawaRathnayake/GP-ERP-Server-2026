import { Prisma } from "#generated/prisma/client.js"
import { NotFoundError } from "#http/errors.js"
import type { Actor } from "#security/auth.plugin.js"
import { SerialNotAvailableError, SerialsMissingError } from "#modules/invoices/invoices.errors.js"
import { SerialItemsNotAvailableError } from "#modules/serial-items/serial-items.errors.js"
import { commit, issue, release, unissue, type StockChange } from "#modules/stock/stock.service.js"
import { pickedWarehouse } from "#modules/warehouses/warehouses.service.js"
import { missingSerials } from "./repairs.rules.js"

// The stock and the units of a repair's spare parts (docs/plans/after-sales.md D19–D21). A part added is held
// (committed: still on the shelf, no longer available); completing the repair uses it (issued from its warehouse);
// reopening or cancelling a completed repair brings it back, held again (unissued); taking it off or cancelling gives it
// back (released). A serial-tracked part's units are scanned (RepairSerialItem, a "pick"), held for the repair while in
// stock, and become usedForRepair on Complete. Every function runs inside the caller's transaction, after it has locked
// the repair's note and the repair (repair-received-notes.service.ts, repairs.service.ts); products are locked before
// units, as invoices and stock adjustments do.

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
      product: { select: { sku: true, trackingType: true } },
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
 * warehouses they come from, and their units become usedForRepair, each with a movement.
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
  const ids = await lockUnits(tx, picks)
  if (ids.length === 0) return
  const units = await tx.serialItem.findMany({ where: { id: { in: ids } }, select: { serialNumber: true, status: true } })
  const gone = units.filter((unit) => unit.status !== "inStock")
  if (gone.length > 0) throw new SerialItemsNotAvailableError(gone.map((unit) => unit.serialNumber))
  await moveUnits(tx, ids, { from: "inStock", to: "usedForRepair", warehouseId: null }, `Used on ${repair.repairNumber}`, actor)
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
  const picks = await tx.repairSerialItem.findMany({ where: { repairId: repair.id, ...livePick }, select: { productId: true, serialItemId: true } })
  await lockUnits(tx, picks)
  const used = await tx.serialItem.findMany({
    where: { id: { in: picks.map((pick) => pick.serialItemId) }, status: "usedForRepair" },
    select: { id: true, productId: true },
  })
  for (const part of parts) {
    const ids = used.filter((unit) => unit.productId === part.productId).map((unit) => unit.id)
    if (ids.length > 0) {
      await moveUnits(tx, ids, { from: "usedForRepair", to: "inStock", warehouseId: part.warehouseId }, `${remarks} (${repair.repairNumber})`, actor)
    }
  }
}

/**
 * One scan on a repair in progress: the code is a unit's serial or one of its accessories' serials. The unit is held for
 * its part. Refused with the reason when it can't be: not a serial-tracked part of this repair, already scanned, held
 * for another repair or scanned on an invoice, not in stock, in another warehouse than the part comes from, or the
 * part has all its units.
 */
export async function scanPart(tx: Tx, repair: RepairRef, code: string, actor: Actor) {
  const key = code.toUpperCase()
  const [found] = await tx.$queryRaw<{ id: number }[]>`
    SELECT s.id FROM "SerialItem" s WHERE NOT s."isDeleted" AND upper(s."serialNumber") = ${key}
    UNION
    SELECT a."serialItemId" AS id FROM "SerialItemAccessory" a WHERE NOT a."isDeleted" AND upper(a."serialNumber") = ${key}
    LIMIT 1`
  if (!found) throw new NotFoundError("Serial number", code)
  await tx.$queryRaw`SELECT id FROM "SerialItem" WHERE id = ${found.id} FOR UPDATE`
  const unit = await tx.serialItem.findUniqueOrThrow({
    where: { id: found.id },
    select: {
      id: true,
      serialNumber: true,
      productId: true,
      status: true,
      warehouseId: true,
      warehouse: { select: { name: true } },
      product: { select: { sku: true } },
      repairPicks: { where: livePick, select: { repairId: true, repair: { select: { repairNumber: true } } } },
      invoicePicks: { where: { ...livePick, invoice: { status: "draft" } }, select: { invoice: { select: { draftNumber: true } } } },
    },
  })
  const parts = await repairParts(tx, repair.id)
  const part = parts.find((line) => line.productId === unit.productId && line.product.trackingType === "serial")
  const scanned = await tx.repairSerialItem.count({ where: { repairId: repair.id, productId: unit.productId, ...livePick } })
  const repairPick = unit.repairPicks[0]
  const invoicePick = unit.invoicePicks[0]
  const problem = !part
    ? `${unit.serialNumber} is ${unit.product.sku}, which isn't a serial-numbered part of this repair`
    : repairPick?.repairId === repair.id
      ? `${unit.serialNumber} is already scanned`
      : repairPick
        ? `${unit.serialNumber} is held for repair ${repairPick.repair.repairNumber}`
        : invoicePick
          ? `${unit.serialNumber} is scanned on invoice ${invoicePick.invoice.draftNumber}`
          : unit.status !== "inStock"
            ? `${unit.serialNumber} isn't in stock`
            : unit.warehouseId !== part.warehouseId
              ? `${unit.serialNumber} is in ${unit.warehouse?.name ?? "no warehouse"}, but this part comes from ${part.warehouse.name}`
              : scanned >= part.quantity
                ? `All ${part.quantity} of ${part.product.sku} are scanned`
                : null
  if (problem) throw new SerialNotAvailableError(problem)

  await tx.repairSerialItem.create({ data: { repairId: repair.id, productId: unit.productId, serialItemId: unit.id, createdBy: actor.id } })
  return { serialItemId: unit.id, serialNumber: unit.serialNumber, sku: unit.product.sku }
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

/** Locks the picked units in id order and returns their ids. */
async function lockUnits(tx: Tx, picks: readonly { serialItemId: number }[]) {
  const ids = picks.map((pick) => pick.serialItemId).toSorted((a, b) => a - b)
  if (ids.length > 0) await tx.$queryRaw`SELECT id FROM "SerialItem" WHERE id = ANY(${ids}::int[]) ORDER BY id FOR UPDATE`
  return ids
}

type UnitMove = { from: "inStock" | "usedForRepair"; to: "inStock" | "usedForRepair"; warehouseId: number | null }

async function moveUnits(tx: Tx, ids: readonly number[], { from, to, warehouseId }: UnitMove, remarks: string, actor: Actor) {
  const now = new Date()
  await tx.serialItem.updateMany({ where: { id: { in: [...ids] } }, data: { status: to, warehouseId, modifiedBy: actor.id, modifiedAt: now } })
  await tx.serialItemMovement.createMany({
    data: ids.map((serialItemId) => ({ serialItemId, fromStatus: from, toStatus: to, remarks, createdBy: actor.id })),
  })
}
