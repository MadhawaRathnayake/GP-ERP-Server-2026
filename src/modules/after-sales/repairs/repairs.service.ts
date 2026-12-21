import type { Prisma, TrackingType } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { BadRequestError, ForbiddenError, NotFoundError } from "#http/errors.js"
import { paginate, searchWords } from "#http/pagination.js"
import type { Actor } from "#security/auth.plugin.js"
import type { PermissionKey } from "#security/permissions.js"
import { dropdownUsers, isDropdownUser } from "#modules/admin/dropdowns/dropdowns.service.js"
import { nextDocumentNumber } from "#modules/system/numbers/numbers.service.js"
import { RepairReceivedNoteStatusError } from "#modules/after-sales/repair-received-notes/repair-received-notes.errors.js"
import { jobHistory, recordJobEvent } from "#modules/after-sales/repair-received-notes/repair-received-notes.service.history.js"
import { allows as noteAllows } from "#modules/after-sales/repair-received-notes/repair-received-notes.rules.js"
import { getSettings, today } from "#modules/admin/settings/settings.service.js"
import { NotEnoughStockError, type StockShortfall } from "#modules/warehouse/stock/stock.errors.js"
import { lockProducts } from "#modules/warehouse/stock/stock.service.js"
import { pickedWarehouse } from "#modules/warehouse/warehouses/warehouses.service.js"
import { RepairExistsError, RepairInvoicedError, RepairStatusError } from "./repairs.errors.js"
import {
  holdParts,
  livePick,
  releaseParts,
  releasePicks,
  repairParts,
  returnParts,
  scanPart,
  useParts,
} from "./repairs.service.parts.js"
import { LIVE_STATUSES as LIVE_INVOICE_STATUSES } from "#modules/after-sales/repair-invoices/repair-invoices.rules.js"
import { allows, makesFree, OPEN_STATUSES, partChanges, picksToRelease, type PartLine } from "./repairs.rules.js"
import type { CreateRepairBody, ListRepairsQuery, ScanRepairSerialBody, UpdateRepairBody } from "./repairs.schema.js"
import { documentMadeWith } from "#http/requestKey.js"

// Repairs (docs/plans/after-sales.md step 3, D19–D21): the old GPR, made from a repair received note confirmed for
// repair, at most one per note, ever. In progress, its spare parts are held and their units scanned; Complete
// (needs a service charge and every unit) uses the parts; Reopen brings a completed one back in progress. Cancelling
// and reopening the whole job are the note's (repair-received-notes.service.ts). Every change moves the note's status
// with it and is written to the job's history, in one transaction (D9). Locks, in this order: the note, the repair,
// the products (stock), then units.

const person = { select: { id: true, name: true } } as const
const customerSummary = { select: { id: true, code: true, name: true } } as const
const noteItems = { where: { isDeleted: false }, orderBy: { lineNo: "asc" }, select: { model: true, serialNumber: true } } as const

const noteSummary = {
  id: true,
  repairReceivedNoteNumber: true,
  status: true,
  isNonGp: true,
  customer: customerSummary,
  customerName: true,
  items: noteItems,
} satisfies Prisma.RepairReceivedNoteSelect

const summaryInclude = {
  repairReceivedNote: { select: noteSummary },
  technician: person,
  creator: person,
} satisfies Prisma.RepairInclude

const detailInclude = {
  ...summaryInclude,
  repairReceivedNote: {
    select: {
      ...noteSummary,
      receivedAt: true,
      oldInvoiceId: true,
      oldInvoiceNumber: true,
      customerPhone: true,
      requesterName: true,
      initialObservations: true,
      cancelReason: true,
      events: jobHistory,
    },
  },
  parts: {
    where: { isDeleted: false },
    orderBy: { lineNo: "asc" },
    include: { product: { select: { sku: true, title: true } }, warehouse: { select: { name: true } } },
  },
  picks: { where: livePick, orderBy: { id: "asc" }, select: { productId: true, serialItem: { select: { id: true, serialNumber: true } } } },
  completer: person,
  invoices: {
    where: { isDeleted: false },
    orderBy: { id: "desc" },
    select: { id: true, draftNumber: true, invoiceNumber: true, status: true, grandTotal: true },
  },
} satisfies Prisma.RepairInclude

export function listRepairs({ q, since, status, ...page }: ListRepairsQuery) {
  const where: Prisma.RepairWhereInput = {
    AND: [
      ...searchWords(q).map((word) => {
        const contains = { contains: word, mode: "insensitive" as const }
        return {
          OR: [
            { repairNumber: contains },
            {
              repairReceivedNote: {
                OR: [
                  { repairReceivedNoteNumber: contains },
                  { customerName: contains },
                  { customer: { OR: [{ code: contains }, { name: contains }] } },
                  { items: { some: { isDeleted: false, OR: [{ model: contains }, { serialNumber: contains }] } } },
                ],
              },
            },
          ],
        }
      }),
      since ? { OR: [{ createdAt: { gte: since } }, { status: { in: OPEN_STATUSES } }] } : {},
    ],
    ...(status && { status }),
    isDeleted: false,
  }
  return paginate(
    page,
    (args) => db.repair.findMany({ where, include: summaryInclude, orderBy: { id: "desc" }, ...args }),
    () => db.repair.count({ where }),
  )
}

/** List rows of just these repairs, e.g. the ones a live `repair` event named. */
export function listRepairsByIds(ids: number[]) {
  return db.repair.findMany({ where: { id: { in: ids }, isDeleted: false }, include: summaryInclude, orderBy: { id: "desc" } })
}

export async function getRepair(id: number) {
  const found = await db.repair.findUnique({ where: { id }, include: detailInclude })
  if (!found || found.isDeleted) throw new NotFoundError("Repair", String(id))
  const { picks, parts, repairReceivedNote, ...repair } = found
  const { events, ...note } = repairReceivedNote
  return {
    ...repair,
    repairReceivedNote: note,
    parts: parts.map((part) => ({
      ...part,
      units: picks.filter((pick) => pick.productId === part.productId).map((pick) => ({ serialItemId: pick.serialItem.id, serialNumber: pick.serialItem.serialNumber })),
    })),
    events,
  }
}

/** The users who can repair (Admin → Dropdowns, TECHNICIAN, as on the repair received note). */
export const listTechnicians = () => dropdownUsers("TECHNICIAN")

/** Made from a note confirmed for repair; its parts are held. The note becomes repairCreated. */
export async function createRepair(
  { repairReceivedNoteId, parts, reportDate, ...data }: CreateRepairBody,
  actor: Actor,
  granted: readonly PermissionKey[],
  requestKey?: string,
) {
  const { timezone } = await getSettings()
  const { id } = await db.$transaction(async (tx) => {
    const made = await documentMadeWith(tx, "Repair", requestKey)
    if (made) return { id: made }
    const note = await lockNote(tx, repairReceivedNoteId)
    const existing = await tx.repair.findUnique({ where: { repairReceivedNoteId }, select: { repairNumber: true } })
    if (existing) throw new RepairExistsError(note.repairReceivedNoteNumber, existing.repairNumber)
    if (!noteAllows("createRepair", note.status)) throw new RepairReceivedNoteStatusError(note.repairReceivedNoteNumber, note.status, "repaired")
    assertChargeAllowed(makesFree(note.isNonGp, null, data.serviceCharge), granted)
    await assertTechnician(data.technicianId)
    await assertPartsAvailable(tx, parts, [])

    const repair = await tx.repair.create({
      data: {
        ...data,
        repairNumber: await nextDocumentNumber(tx, "RP", actor.branchId),
        requestKey,
        repairReceivedNoteId,
        reportDate: reportDate ?? today(timezone),
        branchId: actor.branchId,
        createdBy: actor.id,
      },
    })
    await tx.repairPart.createMany({ data: await partRows(tx, repair.id, parts, [], actor) })
    await holdParts(tx, repair, parts, "Part of the repair", actor)
    await setNoteStatus(tx, note.id, "repairCreated", actor)
    await recordJobEvent(tx, { repairReceivedNoteId, repairId: repair.id, action: "repairCreated", fromStatus: note.status, toStatus: "repairCreated" }, actor)
    return repair
  })
  return getRepair(id)
}

/**
 * In progress only. `parts` replaces every part: added or increased ones are held, the rest given back, and units
 * scanned for a part that no longer fits them are taken off (picksToRelease).
 */
export async function updateRepair(id: number, { parts, ...data }: UpdateRepairBody, actor: Actor, granted: readonly PermissionKey[]) {
  await db.$transaction(async (tx) => {
    const { note, repair } = await lockJob(tx, id)
    if (!allows("edit", repair.status)) throw new RepairStatusError(repair.repairNumber, repair.status, "edited")
    assertChargeAllowed(makesFree(note.isNonGp, repair.serviceCharge, data.serviceCharge), granted)
    if (data.technicianId !== undefined && data.technicianId !== repair.technicianId) await assertTechnician(data.technicianId)
    const modified = { modifiedBy: actor.id, modifiedAt: new Date() }

    if (parts) {
      const before = await repairParts(tx, id)
      await assertPartsAvailable(tx, parts, before)
      const { hold, release } = partChanges(before, parts)
      await lockProducts(tx, [...hold, ...release].map((part) => part.productId))
      await holdParts(tx, repair, hold, "Part added to the repair", actor)
      await releaseParts(tx, repair, release, "Part taken off the repair", actor)
      const picks = await tx.repairSerialItem.findMany({ where: { repairId: id, ...livePick }, select: { productId: true } })
      const unpick = picksToRelease(parts, picks)
      if (unpick.length > 0) await releasePicks(tx, id, actor, unpick)
      await tx.repairPart.updateMany({ where: { repairId: id, isDeleted: false }, data: { isDeleted: true, ...modified } })
      await tx.repairPart.createMany({ data: await partRows(tx, id, parts, before, actor) })
    }
    await tx.repair.update({ where: { id }, data: { ...data, ...modified } })
  })
  return getRepair(id)
}

/** Scans a unit for one of the repair's parts, or a new serial for it (repairs.service.parts.ts, scanPart). */
export async function scanRepairSerial(id: number, { code, newSerialProductId }: ScanRepairSerialBody, actor: Actor) {
  return db.$transaction(async (tx) => {
    const { repair } = await lockJob(tx, id)
    if (!allows("scan", repair.status)) throw new RepairStatusError(repair.repairNumber, repair.status, "changed")
    const unit = await scanPart(tx, repair, code, newSerialProductId, actor)
    await touch(tx, id, actor) // so the live event tells open pages
    return unit
  })
}

/** Takes a scanned unit off (a wrong scan). */
export async function releaseRepairSerial(id: number, serialItemId: number, actor: Actor) {
  await db.$transaction(async (tx) => {
    const { repair } = await lockJob(tx, id)
    if (!allows("scan", repair.status)) throw new RepairStatusError(repair.repairNumber, repair.status, "changed")
    const now = new Date()
    const { count } = await tx.repairSerialItem.updateMany({
      where: { repairId: id, serialItemId, ...livePick },
      data: { releasedAt: now, modifiedBy: actor.id, modifiedAt: now },
    })
    if (count === 0) throw new NotFoundError("Scanned unit", String(serialItemId))
    await touch(tx, id, actor)
  })
}

/** Complete: needs the service charge and every serial unit; the parts are used. The note becomes repairCompleted. */
export async function completeRepair(id: number, actor: Actor) {
  await db.$transaction(async (tx) => {
    const { note, repair } = await lockJob(tx, id)
    if (!allows("complete", repair.status)) throw new RepairStatusError(repair.repairNumber, repair.status, "completed")
    if (repair.serviceCharge === null) throw new BadRequestError("Enter the service charge first (0 when there is no charge)")
    await useParts(tx, repair, actor)
    const now = new Date()
    await tx.repair.update({ where: { id }, data: { status: "completed", completedBy: actor.id, completedAt: now, modifiedBy: actor.id, modifiedAt: now } })
    await setNoteStatus(tx, note.id, "repairCompleted", actor)
    await recordJobEvent(tx, { repairReceivedNoteId: note.id, repairId: id, action: "repairCompleted", fromStatus: note.status, toStatus: "repairCompleted" }, actor)
  })
  return getRepair(id)
}

/** Reopen: a completed repair back in progress, with a reason; its used parts come back, held for it. */
export async function reopenRepair(id: number, reason: string, actor: Actor) {
  await db.$transaction(async (tx) => {
    const { note, repair } = await lockJob(tx, id)
    if (!allows("reopen", repair.status)) throw new RepairStatusError(repair.repairNumber, repair.status, "reopened")
    await assertNotInvoiced(tx, repair)
    await returnParts(tx, repair, "Repair reopened", actor)
    await tx.repair.update({
      where: { id },
      data: { status: "inProgress", completedBy: null, completedAt: null, modifiedBy: actor.id, modifiedAt: new Date() },
    })
    await setNoteStatus(tx, note.id, "repairCreated", actor)
    await recordJobEvent(
      tx,
      { repairReceivedNoteId: note.id, repairId: id, action: "repairReopened", fromStatus: note.status, toStatus: "repairCreated", reason },
      actor,
    )
  })
  return getRepair(id)
}

/**
 * 409 REPAIR_INVOICED when the repair has an invoice that isn't cancelled (at most one, Invoice_repairId_live_key): it
 * bills the repair as it is, so the invoice is cancelled first (plan D20, D22).
 */
export async function assertNotInvoiced(tx: Tx, repair: { id: number; repairNumber: string }) {
  const invoice = await tx.invoice.findFirst({
    where: { repairId: repair.id, status: { in: [...LIVE_INVOICE_STATUSES] } },
    select: { draftNumber: true, invoiceNumber: true },
  })
  if (invoice) throw new RepairInvoicedError(repair.repairNumber, invoice.invoiceNumber ?? invoice.draftNumber)
}

// ─── Helpers ───

type Tx = Prisma.TransactionClient

async function assertTechnician(userId: string) {
  if (!(await isDropdownUser("TECHNICIAN", userId))) {
    throw new BadRequestError(`User ${userId} isn't a technician (Admin → Dropdowns, "Technician on repair received notes")`)
  }
}

/** 403 when the change makes a non-GP repair free and the user may not (REPAIRS.NO_CHARGE). */
function assertChargeAllowed(makingFree: boolean, granted: readonly PermissionKey[]) {
  if (makingFree && !granted.includes("REPAIRS.NO_CHARGE")) {
    throw new ForbiddenError("REPAIRS.NO_CHARGE", "You may not repair a non-GP item for no charge: enter the service charge, or ask someone who may")
  }
}

/** Locks the note row and returns it. */
async function lockNote(tx: Tx, id: number) {
  await tx.$executeRaw`SELECT 1 FROM "RepairReceivedNote" WHERE id = ${id} FOR UPDATE`
  const note = await tx.repairReceivedNote.findUnique({
    where: { id },
    select: { id: true, repairReceivedNoteNumber: true, status: true, isNonGp: true, isDeleted: true },
  })
  if (!note || note.isDeleted) throw new NotFoundError("Repair received note", String(id))
  return note
}

/** Locks the repair's note, then the repair (the order cancelling the job locks them in), and returns both. */
async function lockJob(tx: Tx, id: number) {
  const found = await tx.repair.findUnique({ where: { id }, select: { repairReceivedNoteId: true, isDeleted: true } })
  if (!found || found.isDeleted) throw new NotFoundError("Repair", String(id))
  const note = await lockNote(tx, found.repairReceivedNoteId)
  await tx.$executeRaw`SELECT 1 FROM "Repair" WHERE id = ${id} FOR UPDATE`
  const repair = await tx.repair.findUniqueOrThrow({
    where: { id },
    select: { id: true, repairNumber: true, status: true, technicianId: true, serviceCharge: true },
  })
  return { note, repair }
}

function setNoteStatus(tx: Tx, id: number, status: "repairCreated" | "repairCompleted", actor: Actor) {
  return tx.repairReceivedNote.update({ where: { id }, data: { status, modifiedBy: actor.id, modifiedAt: new Date() } })
}

function touch(tx: Tx, id: number, actor: Actor) {
  return tx.repair.update({ where: { id }, data: { modifiedBy: actor.id, modifiedAt: new Date() } })
}

/**
 * The parts' rows to save. Each keeps the tracking type it had on the repair (`before`), else takes its product's, so a
 * repair keeps its rule if a product's tracking type changes (docs/plans/serial-numbers.md §C).
 */
async function partRows(tx: Tx, repairId: number, parts: readonly PartLine[], before: readonly { productId: string; trackingType: TrackingType }[], actor: Actor) {
  const products = await tx.product.findMany({ where: { id: { in: parts.map((part) => part.productId) } }, select: { id: true, trackingType: true } })
  const trackingTypeOf = (productId: string) =>
    before.find((part) => part.productId === productId)?.trackingType ?? products.find((product) => product.id === productId)!.trackingType
  return parts.map((part, index) => ({ repairId, lineNo: index + 1, ...part, trackingType: trackingTypeOf(part.productId), createdBy: actor.id }))
}

/**
 * A part added, increased or moved to another warehouse must be a current product, from a warehouse that isn't
 * deleted, with that many free there (on hand − reserved; 409 NOT_ENOUGH_STOCK), so a mistake shows when it is made.
 * Holding the part (committed) checks available stock; completing it checks the warehouse again.
 */
async function assertPartsAvailable(tx: Tx, parts: readonly PartLine[], before: readonly PartLine[]) {
  const changed = parts.filter((part) => {
    const was = before.find((line) => line.productId === part.productId)
    return !was || part.quantity > was.quantity || part.warehouseId !== was.warehouseId
  })
  if (changed.length === 0) return
  const products = await tx.product.findMany({ where: { id: { in: changed.map((part) => part.productId) } }, select: { id: true, sku: true, isDeleted: true } })
  const shortfalls: StockShortfall[] = []
  for (const part of changed) {
    const product = products.find((row) => row.id === part.productId)
    if (!product || product.isDeleted) throw new BadRequestError(`Product ${part.productId} doesn't exist or is deleted`)
    const warehouse = await pickedWarehouse(tx, part.warehouseId)
    const level = await tx.stockLevel.findUnique({ where: { productId_warehouseId: { productId: part.productId, warehouseId: part.warehouseId } } })
    const free = (level?.onHand ?? 0) - (level?.reserved ?? 0)
    if (free < part.quantity) shortfalls.push({ productId: part.productId, sku: product.sku, figure: `free in ${warehouse.name}`, has: free, needed: part.quantity })
  }
  if (shortfalls.length > 0) throw new NotEnoughStockError(shortfalls)
}
