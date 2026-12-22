import type { Prisma, TrackingType } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { NotFoundError } from "#http/errors.js"
import type { Actor } from "#security/auth.plugin.js"
import { SerialItemsNotAvailableError } from "#modules/warehouse/serial-items/serial-items.errors.js"
import { findUnitId, lockUnitRows, moveUnits, registerUnits, recordWarehouseOfUnits } from "#modules/warehouse/serial-items/serial-items.service.units.js"
import { pickedWarehouse } from "#modules/warehouse/warehouses/warehouses.service.js"
import {
  InvoiceCancelRequestedError,
  InvoiceNotDraftError,
  RepairInvoiceError,
  SerialNotAvailableError,
  SerialNotFoundError,
  SerialsMissingError,
  WarrantyInvoiceError,
} from "./invoices.errors.js"
import { editableStatuses } from "./invoices.rules.js"
import type { ScanSerialBody } from "./invoices.schema.js"

// Serial numbers on invoices (docs/plans/serial-numbers.md §3.5 and §C). Finance makes the draft; the warehouse scans
// units for its lines (InvoiceSerialItem, a "pick"), usually on the Zebra TC21. Every line can take as many units as its
// quantity: a serial-tracked line needs all of them before the invoice is finalized, a quantity-tracked line may have
// some. A serial the system doesn't know is registered when the scan names its product (`newSerialProductId`: the
// worker scanned it twice to confirm it). A picked unit is kept for the draft (no other invoice can pick it) and stays
// in stock until finalizing sells it; cancelling gives it back. All units of an invoice are scanned in one warehouse,
// the one its delivery note is usually issued from. A warranty claim's invoice is scanned through its own routes
// (modules/after-sales/warranty-invoices, with `warrantyClaim` true). The functions taking `tx` run inside the invoice service's
// transaction, after it has locked the invoice.

type Tx = Prisma.TransactionClient

const livePick = { releasedAt: null, isDeleted: false } as const

type DraftLine = Awaited<ReturnType<typeof lockDraft>>["lines"][number]

/**
 * One scan on a draft, in the warehouse the worker is in: a unit's serial, one of its accessory serials, a pallet
 * number (its units in stock, up to what each line still takes), or, with `newSerialProductId`, a new serial of that
 * product. Refused with the reason when it can't be picked.
 */
export async function scanSerial(invoiceId: number, { code, warehouseId, newSerialProductId }: ScanSerialBody, actor: Actor, warrantyClaim = false) {
  return db.$transaction(async (tx) => {
    const { draftNumber, lines } = await lockDraft(tx, invoiceId, warrantyClaim)
    const warehouse = await pickedWarehouse(tx, warehouseId)
    await assertScannedInOneWarehouse(tx, invoiceId, warehouse)
    const scanned = await scannedPerProduct(tx, invoiceId)
    const room = (productId: string) => quantityOf(lines, productId) - (scanned.get(productId) ?? 0)

    const unitId = await findUnitId(tx, code)
    const unitIds = unitId !== null ? [unitId] : await palletUnitIds(tx, code, lines)
    if (unitIds.length > 0) {
      const { added, problems } = await pickableUnits(tx, invoiceId, unitIds, lines, room)
      if (added.length === 0) throw new SerialNotAvailableError(unitId === null ? `Pallet ${code}: ${problems[0]}` : problems[0]!)
      await pick(tx, invoiceId, added, warehouseId, actor)
      return { added, skipped: problems.length, isNew: false }
    }

    if (newSerialProductId === undefined) throw new SerialNotFoundError(code)
    const line = lines.find((row) => row.productId === newSerialProductId)
    if (!line) throw new SerialNotAvailableError(`Product ${newSerialProductId} isn't on this invoice`)
    if (room(line.productId) <= 0) throw new SerialNotAvailableError(`All ${quantityOf(lines, line.productId)} of ${line.product.sku} are scanned`)
    const [unit] = await registerUnits(
      tx,
      line.productId,
      [{ serialNumber: code, palletNumber: null, accessories: [] }],
      { warehouseId, remarks: `New serial scanned on ${draftNumber}` },
      actor,
    )
    const added = [{ serialItemId: unit!.id, serialNumber: unit!.serialNumber, sku: line.product.sku, productId: line.productId }]
    await pick(tx, invoiceId, added, warehouseId, actor)
    return { added, skipped: 0, isNew: true }
  })
}

/**
 * Takes a scanned unit off a draft (a wrong scan). A unit registered by its scan stays registered, in stock. A prepared
 * invoice goes back to draft: its item preparer is added again once its units are scanned again.
 */
export async function releaseSerial(invoiceId: number, serialItemId: number, actor: Actor, warrantyClaim = false) {
  await db.$transaction(async (tx) => {
    await lockDraft(tx, invoiceId, warrantyClaim)
    const { count } = await tx.invoiceSerialItem.updateMany({
      where: { invoiceId, serialItemId, ...livePick },
      data: { releasedAt: new Date(), modifiedBy: actor.id, modifiedAt: new Date() },
    })
    if (count === 0) throw new NotFoundError("Scanned unit", String(serialItemId))
    await backToDraft(tx, invoiceId, actor)
  })
}

/** A prepared invoice whose lines or units change is a draft again, until its item preparer is added again. */
export async function backToDraft(tx: Tx, invoiceId: number, actor: Actor) {
  await tx.invoice.updateMany({
    where: { id: invoiceId, status: "prepared" },
    data: { status: "draft", modifiedBy: actor.id, modifiedAt: new Date() },
  })
}

/**
 * After a draft's lines are replaced: a product whose lines are gone, or now take fewer units than are scanned, loses
 * its scanned units (the warehouse scans it again).
 */
export async function releasePicksBeyondLines(tx: Tx, invoiceId: number, lines: readonly { productId: string; quantity: number }[], actor: Actor) {
  const scanned = await scannedPerProduct(tx, invoiceId)
  const over = [...scanned].filter(([productId, count]) => count > quantityOf(lines, productId)).map(([productId]) => productId)
  if (over.length > 0) await release(tx, { invoiceId, productId: { in: over } }, actor)
}

/** Cancelling a draft: its picks are released. */
export const releaseAllPicks = (tx: Tx, invoiceId: number, actor: Actor) => release(tx, { invoiceId }, actor)

type ScannedLine = { productId: string; quantity: number; trackingType: TrackingType; product: { sku: string } }

/**
 * Every serial-tracked line must have exactly its quantity scanned (409 SERIALS_MISSING otherwise), before the item
 * preparer is added and again on finalizing. Returns the live picks.
 */
export async function assertSerialsScanned(tx: Tx, invoiceId: number, lines: readonly ScannedLine[]) {
  const picks = await tx.invoiceSerialItem.findMany({ where: { invoiceId, ...livePick }, select: { productId: true, serialItemId: true } })
  const missing = lines
    .filter((line) => line.trackingType === "serial")
    .map((line) => ({ sku: line.product.sku, quantity: line.quantity, scanned: picks.filter((pick) => pick.productId === line.productId).length }))
    .filter((line) => line.scanned !== line.quantity)
  if (missing.length > 0) throw new SerialsMissingError(missing)
  return picks
}

/** Finalizing: the serials are checked again, and every scanned unit, still in stock, is sold on the invoice. */
export async function sellPickedUnits(tx: Tx, invoiceId: number, invoiceNumber: string, lines: readonly ScannedLine[], actor: Actor) {
  const picks = await assertSerialsScanned(tx, invoiceId, lines)
  const ids = picks.map((pick) => pick.serialItemId)
  await lockUnitRows(tx, ids)
  const units = await tx.serialItem.findMany({ where: { id: { in: ids } }, select: { serialNumber: true, status: true } })
  const gone = units.filter((unit) => unit.status !== "inStock")
  if (gone.length > 0) throw new SerialItemsNotAvailableError(gone.map((unit) => unit.serialNumber))
  await moveUnits(tx, ids, { to: "sold", invoiceId, remarks: `Sold on ${invoiceNumber}` }, actor)
}

/**
 * Cancelling a finalized invoice: its units go back into stock, and its picks are released. Units not yet issued are
 * still where they were scanned; issued ones come back into `issuedFrom`, the warehouse they left.
 */
export async function returnSoldUnits(tx: Tx, invoiceId: number, invoiceNumber: string | null, issuedFrom: number | null, actor: Actor) {
  const units = await tx.serialItem.findMany({ where: { invoiceId, status: "sold" }, select: { id: true } })
  const ids = units.map((unit) => unit.id)
  await lockUnitRows(tx, ids)
  const remarks = `${invoiceNumber ?? "Invoice"} cancelled`
  if (issuedFrom === null) await moveUnits(tx, ids, { to: "inStock", invoiceId, remarks }, actor)
  else await moveUnits(tx, ids, { to: "inStock", warehouseId: issuedFrom, invoiceId, remarks }, actor)
  await releaseAllPicks(tx, invoiceId, actor)
}

// ─── Helpers ───

/**
 * Locks a draft or prepared invoice and returns its draft number and lines: a warranty claim's when `warrantyClaim`, else any
 * other but a repair's (a repair's parts are scanned on the repair, and its invoice moves no stock).
 */
async function lockDraft(tx: Tx, invoiceId: number, warrantyClaim: boolean) {
  await tx.$executeRaw`SELECT 1 FROM "Invoice" WHERE id = ${invoiceId} FOR UPDATE`
  const invoice = await tx.invoice.findUnique({
    where: { id: invoiceId },
    select: {
      status: true,
      draftNumber: true,
      repairId: true,
      warrantyClaimId: true,
      cancelRequestedAt: true,
      items: { where: { isDeleted: false }, select: { productId: true, quantity: true, product: { select: { sku: true } } } },
    },
  })
  if (!invoice) throw new NotFoundError("Invoice", String(invoiceId))
  if (invoice.repairId !== null) throw new RepairInvoiceError(invoiceId)
  if (warrantyClaim && invoice.warrantyClaimId === null) throw new NotFoundError("Warranty invoice", String(invoiceId))
  if (!warrantyClaim && invoice.warrantyClaimId !== null) throw new WarrantyInvoiceError(invoiceId)
  if (!editableStatuses.includes(invoice.status)) throw new InvoiceNotDraftError(invoiceId)
  if (invoice.cancelRequestedAt !== null) throw new InvoiceCancelRequestedError(invoiceId)
  return { draftNumber: invoice.draftNumber, lines: invoice.items }
}

/** How many units the invoice's lines of a product take, added up over its lines. */
function quantityOf(lines: readonly { productId: string; quantity: number }[], productId: string) {
  return lines.filter((line) => line.productId === productId).reduce((total, line) => total + line.quantity, 0)
}

/** Units scanned on the invoice, per product. */
async function scannedPerProduct(tx: Tx, invoiceId: number) {
  const rows = await tx.invoiceSerialItem.groupBy({ by: ["productId"], where: { invoiceId, ...livePick }, _count: { _all: true } })
  return new Map(rows.map((row) => [row.productId, row._count._all]))
}

/** Refuses a scan in another warehouse than the one the invoice's units were scanned in. */
async function assertScannedInOneWarehouse(tx: Tx, invoiceId: number, warehouse: { id: number; name: string }) {
  const other = await tx.invoiceSerialItem.findFirst({
    where: { invoiceId, ...livePick, serialItem: { warehouseId: { not: warehouse.id } } },
    select: { serialItem: { select: { warehouse: { select: { name: true } } } } },
  })
  const otherName = other?.serialItem.warehouse?.name
  if (otherName) {
    throw new SerialNotAvailableError(`This invoice's units are scanned in ${otherName}: scan there too, or take them off first to scan in ${warehouse.name}`)
  }
}

/** The units in stock on a pallet, of products on the invoice. */
async function palletUnitIds(tx: Tx, code: string, lines: readonly DraftLine[]) {
  const productIds = lines.map((line) => line.productId)
  const rows = await tx.$queryRaw<{ id: number }[]>`
    SELECT id FROM "SerialItem"
    WHERE NOT "isDeleted" AND "status" = 'inStock' AND upper("palletNumber") = ${code.toUpperCase()} AND "productId" = ANY(${productIds}::text[])`
  return rows.map((row) => row.id)
}

/**
 * Locks the units and sorts them into those that can be picked for the invoice (as many as each line still takes) and
 * the reasons the others can't: another product, already scanned, on another invoice, held for a repair, not in stock,
 * or the line is full.
 */
async function pickableUnits(tx: Tx, invoiceId: number, ids: readonly number[], lines: readonly DraftLine[], room: (productId: string) => number) {
  // A repair's scan locks its unit too, so the two can't both take one (each pick table only knows its own picks).
  await lockUnitRows(tx, ids)
  const units = await tx.serialItem.findMany({
    where: { id: { in: [...ids] } },
    select: {
      id: true,
      serialNumber: true,
      productId: true,
      status: true,
      product: { select: { sku: true } },
      invoicePicks: { where: livePick, select: { invoiceId: true, invoice: { select: { draftNumber: true, invoiceNumber: true } } } },
      repairPicks: { where: livePick, select: { repair: { select: { repairNumber: true } } } },
    },
    orderBy: { serialNumber: "asc" },
  })
  const takenNow = new Map<string, number>()
  const added: { serialItemId: number; serialNumber: string; sku: string; productId: string }[] = []
  const problems: string[] = []
  for (const unit of units) {
    const onInvoice = lines.some((line) => line.productId === unit.productId)
    const pick = unit.invoicePicks[0]
    const hold = unit.repairPicks[0]
    const left = room(unit.productId) - (takenNow.get(unit.productId) ?? 0)
    if (!onInvoice) problems.push(`${unit.serialNumber} is ${unit.product.sku}, which isn't on this invoice`)
    else if (pick?.invoiceId === invoiceId) problems.push(`${unit.serialNumber} is already scanned`)
    else if (pick) problems.push(`${unit.serialNumber} is on ${pick.invoice.invoiceNumber ?? pick.invoice.draftNumber}`)
    else if (hold) problems.push(`${unit.serialNumber} is held for repair ${hold.repair.repairNumber}`)
    else if (unit.status !== "inStock") problems.push(`${unit.serialNumber} is ${unit.status === "sold" ? "sold" : "no longer in stock"}`)
    else if (left <= 0) problems.push(`All ${quantityOf(lines, unit.productId)} of ${unit.product.sku} are scanned`)
    else {
      takenNow.set(unit.productId, (takenNow.get(unit.productId) ?? 0) + 1)
      added.push({ serialItemId: unit.id, serialNumber: unit.serialNumber, sku: unit.product.sku, productId: unit.productId })
    }
  }
  return { added, problems }
}

/** Picks units for the invoice, and records the warehouse they were scanned in as where they are. */
async function pick(tx: Tx, invoiceId: number, units: readonly { serialItemId: number; productId: string }[], warehouseId: number, actor: Actor) {
  await tx.invoiceSerialItem.createMany({
    data: units.map((unit) => ({ invoiceId, productId: unit.productId, serialItemId: unit.serialItemId, createdBy: actor.id })),
  })
  await recordWarehouseOfUnits(tx, units.map((unit) => unit.serialItemId), warehouseId, actor)
}

function release(tx: Tx, where: Prisma.InvoiceSerialItemWhereInput, actor: Actor) {
  const now = new Date()
  return tx.invoiceSerialItem.updateMany({ where: { ...where, ...livePick }, data: { releasedAt: now, modifiedBy: actor.id, modifiedAt: now } })
}
