import type { Prisma } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { BadRequestError, ForbiddenError, NotFoundError } from "#http/errors.js"
import { paginate, searchWords } from "#http/pagination.js"
import type { Actor } from "#security/auth.plugin.js"
import type { PermissionKey } from "#security/permissions.js"
import { dropdownUsers, isDropdownUser } from "#modules/admin/dropdowns/dropdowns.service.js"
import { nextDocumentNumber } from "#modules/system/numbers/numbers.service.js"
import { assertReferencesFit, referenceNumbers, unitSaleProblem } from "#modules/sales/quotations/quotations.service.references.js"
import { holdParts, releaseParts, releasePicks, repairParts, returnParts } from "#modules/after-sales/repairs/repairs.service.parts.js"
import { assertNotInvoiced } from "#modules/after-sales/repairs/repairs.service.js"
import { ItemAlreadyInRepairError, RepairReceivedNoteStatusError } from "./repair-received-notes.errors.js"
import { jobHistory, recordJobEvent, statusCancelledAt } from "./repair-received-notes.service.history.js"
import { allows, customerProblems, OPEN_STATUSES, reopenStatus, requesterProblems } from "./repair-received-notes.rules.js"
import type {
  CreateRepairReceivedNoteBody,
  ListRepairReceivedNotesQuery,
  RepairReceivedNoteItemInput,
  UpdateRepairReceivedNoteBody,
} from "./repair-received-notes.schema.js"
import { documentMadeWith } from "#http/requestKey.js"

// Repair received notes (docs/plans/after-sales.md, steps 1 and 3): an item a customer brings in for repair, the old RRN.
// Saved as received; Confirm Repair makes it repairConfirmed; making its repair (modules/after-sales/repairs) repairCreated, and
// completing it repairCompleted. The note is the head of the repair job (plan D20): cancelling it cancels the whole job
// (its repair too, giving the parts back), and reopening brings the job back where it was. Its status changes only in
// the transaction that causes it (D9), and every step is written to the job's history. An item's serial that the
// system knows links its unit, which fills the product and shows the invoice, customer and warranty it was sold with.
// Locks, in this order: the note, its repair, the products (stock), then units.

const person = { select: { id: true, name: true } } as const
const customerSummary = { select: { id: true, code: true, name: true } } as const

const summaryInclude = {
  customer: customerSummary,
  receivedBy: person,
  creator: person,
  items: { where: { isDeleted: false }, orderBy: { lineNo: "asc" }, select: { model: true, serialNumber: true } },
} satisfies Prisma.RepairReceivedNoteInclude

// A unit with what a repair needs to know: its product, and the invoice (with customer and warranty) it was sold on.
const unitSelect = {
  id: true,
  serialNumber: true,
  status: true,
  productId: true,
  product: { select: { id: true, sku: true, title: true } },
  invoice: {
    select: {
      id: true,
      invoiceNumber: true,
      customer: customerSummary,
      items: { where: { isDeleted: false }, select: { productId: true, warrantyEndsAt: true } },
    },
  },
} satisfies Prisma.SerialItemSelect

const detailInclude = {
  ...summaryInclude,
  // What the printed note shows of a GP customer.
  customer: { select: { ...customerSummary.select, phones: true, email: true, houseNumber: true, street: true, city: true, district: true } },
  items: {
    where: { isDeleted: false },
    orderBy: { lineNo: "asc" },
    include: { product: { select: { sku: true, title: true } }, serialItem: { select: unitSelect } },
  },
  confirmer: person,
  canceller: person,
  repair: { select: { id: true, repairNumber: true, status: true } },
  events: jobHistory,
} satisfies Prisma.RepairReceivedNoteInclude

export function listRepairReceivedNotes({ q, since, status, ...page }: ListRepairReceivedNotesQuery) {
  const where: Prisma.RepairReceivedNoteWhereInput = {
    AND: [
      ...searchWords(q).map((word) => {
        const contains = { contains: word, mode: "insensitive" as const }
        return {
          OR: [
            { repairReceivedNoteNumber: contains },
            { customerName: contains },
            // Who brought it in, so every claim one person made can be found.
            { requesterName: contains },
            { requesterPhone: contains },
            { customer: { OR: [{ code: contains }, { name: contains }] } },
            { items: { some: { isDeleted: false, OR: [{ model: contains }, { serialNumber: contains }] } } },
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
    (args) => db.repairReceivedNote.findMany({ where, include: summaryInclude, orderBy: { id: "desc" }, ...args }),
    () => db.repairReceivedNote.count({ where }),
  )
}

/** List rows of just these notes, e.g. the ones a live `repairReceivedNote` event named. */
export function listRepairReceivedNotesByIds(ids: number[]) {
  return db.repairReceivedNote.findMany({ where: { id: { in: ids }, isDeleted: false }, include: summaryInclude, orderBy: { id: "desc" } })
}

export async function getRepairReceivedNote(id: number) {
  const note = await db.repairReceivedNote.findUnique({ where: { id }, include: detailInclude })
  if (!note || note.isDeleted) throw new NotFoundError("Repair received note", String(id))
  return { ...note, items: note.items.map(({ serialItem, ...item }) => ({ ...item, serialItem: serialItem && withWarranty(serialItem) })) }
}

/** The users who can take items in (Admin → Dropdowns, TECHNICIAN). */
export const listTechnicians = () => dropdownUsers("TECHNICIAN")

/** The unit a serial (or an accessory's serial) belongs to, for the form to fill the product, customer and invoice. */
export async function lookUpSerial(serialNumber: string) {
  const unitId = await findUnitId(db, serialNumber)
  const unit = unitId === null ? null : await db.serialItem.findUnique({ where: { id: unitId }, select: unitSelect })
  if (!unit) throw new NotFoundError("Serial number", serialNumber)
  return withWarranty(unit)
}

/** Saved as received. */
export async function createRepairReceivedNote({ items, receivedAt, ...data }: CreateRepairReceivedNoteBody, actor: Actor, requestKey?: string) {
  const { id } = await db.$transaction(async (tx) => {
    const made = await documentMadeWith(tx, "RepairReceivedNote", requestKey)
    if (made) return { id: made }
    await assertTechnician(data.receivedById)
    const owner = { isNonGp: data.isNonGp, customerId: data.customerId, oldInvoiceId: data.oldInvoiceId }
    await assertReferencesFit({ buyerId: owner.customerId ?? undefined, oldInvoiceId: owner.oldInvoiceId, oldSerialItemId: null }, tx)
    const lines = await itemLines(tx, items, null, owner)
    const note = await tx.repairReceivedNote.create({
      data: {
        ...data,
        ...(await referenceNumbers({ oldInvoiceId: data.oldInvoiceId }, tx)),
        repairReceivedNoteNumber: await nextDocumentNumber(tx, "RN", actor.branchId),
        requestKey,
        receivedAt: receivedTime(receivedAt),
        branchId: actor.branchId,
        createdBy: actor.id,
      },
    })
    await tx.repairReceivedNoteItem.createMany({ data: lines.map((line) => ({ ...line, repairReceivedNoteId: note.id, createdBy: actor.id })) })
    await recordJobEvent(tx, { repairReceivedNoteId: note.id, action: "received", fromStatus: null, toStatus: "received" }, actor)
    return note
  })
  return getRepairReceivedNote(id)
}

/** While received only. `items` replaces every item. The customer rules are checked against the note as it will be. */
export async function updateRepairReceivedNote(id: number, { items, receivedAt, ...data }: UpdateRepairReceivedNoteBody, actor: Actor) {
  await db.$transaction(async (tx) => {
    const before = await lockNote(tx, id)
    if (!allows("edit", before.status)) throw new RepairReceivedNoteStatusError(before.repairReceivedNoteNumber, before.status, "edited")
    const owner = {
      isNonGp: data.isNonGp ?? before.isNonGp,
      customerId: data.customerId !== undefined ? data.customerId : before.customerId,
      oldInvoiceId: data.oldInvoiceId !== undefined ? data.oldInvoiceId : before.oldInvoiceId,
    }
    const problems = customerProblems({
      ...owner,
      customerName: data.customerName !== undefined ? data.customerName : before.customerName,
      customerPhone: data.customerPhone !== undefined ? data.customerPhone : before.customerPhone,
      customerAddress: data.customerAddress !== undefined ? data.customerAddress : before.customerAddress,
      customerEmail: data.customerEmail !== undefined ? data.customerEmail : before.customerEmail,
    })
    Object.assign(
      problems,
      requesterProblems({
        isNonGp: owner.isNonGp,
        requesterName: data.requesterName !== undefined ? data.requesterName : before.requesterName,
        requesterPhone: data.requesterPhone !== undefined ? data.requesterPhone : before.requesterPhone,
        requesterAddress: data.requesterAddress !== undefined ? data.requesterAddress : before.requesterAddress,
        requesterNote: data.requesterNote !== undefined ? data.requesterNote : before.requesterNote,
      }),
    )
    if (Object.keys(problems).length > 0) throw new BadRequestError(Object.values(problems).join(". "), problems)
    if (data.receivedById !== undefined && data.receivedById !== before.receivedById) await assertTechnician(data.receivedById)
    // Who the item belongs to changed: the invoice, and the units already on the note, must still fit.
    const ownerChanged = owner.isNonGp !== before.isNonGp || owner.customerId !== before.customerId || owner.oldInvoiceId !== before.oldInvoiceId
    if (ownerChanged) await assertReferencesFit({ buyerId: owner.customerId ?? undefined, oldInvoiceId: owner.oldInvoiceId, oldSerialItemId: null }, tx)
    if (ownerChanged && !items) {
      const saved = await tx.repairReceivedNoteItem.findMany({ where: { repairReceivedNoteId: id, isDeleted: false, serialItemId: { not: null } }, select: { serialItemId: true } })
      await assertUnitsFit(tx, saved.map((item) => item.serialItemId!), owner)
    }

    const modified = { modifiedBy: actor.id, modifiedAt: new Date() }
    if (items) {
      const lines = await itemLines(tx, items, id, owner)
      await tx.repairReceivedNoteItem.updateMany({ where: { repairReceivedNoteId: id, isDeleted: false }, data: { isDeleted: true, ...modified } })
      await tx.repairReceivedNoteItem.createMany({ data: lines.map((line) => ({ ...line, repairReceivedNoteId: id, createdBy: actor.id })) })
    }
    await tx.repairReceivedNote.update({
      where: { id },
      data: {
        ...data,
        ...(await referenceNumbers({ oldInvoiceId: data.oldInvoiceId }, tx)),
        ...(receivedAt && { receivedAt: receivedTime(receivedAt) }),
        ...modified,
      },
    })
  })
  return getRepairReceivedNote(id)
}

/** Confirm Repair: the item will be repaired. */
export async function confirmRepair(id: number, actor: Actor) {
  await db.$transaction(async (tx) => {
    const note = await lockNote(tx, id)
    if (!allows("confirm", note.status)) throw new RepairReceivedNoteStatusError(note.repairReceivedNoteNumber, note.status, "confirmed")
    const now = new Date()
    await tx.repairReceivedNote.update({
      where: { id },
      data: { status: "repairConfirmed", confirmedBy: actor.id, confirmedAt: now, modifiedBy: actor.id, modifiedAt: now },
    })
    await recordJobEvent(tx, { repairReceivedNoteId: id, action: "confirmed", fromStatus: note.status, toStatus: "repairConfirmed" }, actor)
  })
  return getRepairReceivedNote(id)
}

/**
 * Cancels the whole job, with a reason (plan D20): the note, and its repair if made. A completed repair's used parts come
 * back on hand first; then every held part is given back and its scanned units are freed. A job whose repair has an
 * invoice that isn't cancelled is refused (409 REPAIR_INVOICED): the invoice is cancelled first. Cancelling one whose
 * repair is completed (its parts already left stock) is a guard (REPAIR_RECEIVED_NOTES.CANCEL_COMPLETED, D27).
 */
export async function cancelJob(id: number, reason: string, actor: Actor, granted: readonly PermissionKey[]) {
  await db.$transaction(async (tx) => {
    const note = await lockNote(tx, id)
    if (!allows("cancel", note.status)) throw new RepairReceivedNoteStatusError(note.repairReceivedNoteNumber, note.status, "cancelled")
    const repair = await lockRepairOf(tx, id)
    if (repair) await assertNotInvoiced(tx, repair)
    if (repair?.status === "completed" && !granted.includes("REPAIR_RECEIVED_NOTES.CANCEL_COMPLETED")) {
      throw new ForbiddenError(
        "REPAIR_RECEIVED_NOTES.CANCEL_COMPLETED",
        "You may not cancel a job whose repair is completed (its spare parts have left stock): ask someone who may",
      )
    }
    const now = new Date()
    if (repair && repair.status !== "cancelled") {
      if (repair.status === "completed") await returnParts(tx, repair, "Repair cancelled", actor)
      const parts = await repairParts(tx, repair.id)
      await releaseParts(tx, repair, parts, "Repair cancelled", actor)
      await releasePicks(tx, repair.id, actor)
      await tx.repair.update({
        where: { id: repair.id },
        data: { status: "cancelled", completedBy: null, completedAt: null, modifiedBy: actor.id, modifiedAt: now },
      })
    }
    await tx.repairReceivedNote.update({
      where: { id },
      data: { status: "cancelled", cancelReason: reason, cancelledBy: actor.id, cancelledAt: now, modifiedBy: actor.id, modifiedAt: now },
    })
    await recordJobEvent(tx, { repairReceivedNoteId: id, repairId: repair?.id, action: "cancelled", fromStatus: note.status, toStatus: "cancelled", reason }, actor)
  })
  return getRepairReceivedNote(id)
}

/**
 * Reopens a cancelled job, with a reason, back to the step it was cancelled at (reopenStatus): a repair comes back in
 * progress with its parts held again (409 NOT_ENOUGH_STOCK naming the part when one was sold meanwhile); its units are
 * scanned again. The item must still fit the note (its invoice, and not in for repair on another open note).
 */
export async function reopenJob(id: number, reason: string, actor: Actor) {
  await db.$transaction(async (tx) => {
    const note = await lockNote(tx, id)
    if (!allows("reopen", note.status)) throw new RepairReceivedNoteStatusError(note.repairReceivedNoteNumber, note.status, "reopened")
    const repair = await lockRepairOf(tx, id)
    // A job that had a repair always comes back with it in progress (one repair per note, ever).
    const status = repair ? "repairCreated" : reopenStatus(await statusCancelledAt(tx, id), note.confirmedAt !== null)

    const now = new Date()
    if (repair) {
      const parts = await repairParts(tx, repair.id)
      await holdParts(tx, repair, parts, "Repair reopened", actor)
      await tx.repair.update({ where: { id: repair.id }, data: { status: "inProgress", modifiedBy: actor.id, modifiedAt: now } })
    }
    // The item must still fit the note. Its units are locked after the products the parts locked, as everywhere.
    const owner = { isNonGp: note.isNonGp, customerId: note.customerId, oldInvoiceId: note.oldInvoiceId }
    await assertReferencesFit({ buyerId: owner.customerId ?? undefined, oldInvoiceId: owner.oldInvoiceId, oldSerialItemId: null }, tx)
    const units = await tx.repairReceivedNoteItem.findMany({ where: { repairReceivedNoteId: id, isDeleted: false, serialItemId: { not: null } }, select: { serialItemId: true } })
    const unitIds = units.map((item) => item.serialItemId!).toSorted((a, b) => a - b)
    if (unitIds.length > 0) await tx.$queryRaw`SELECT id FROM "SerialItem" WHERE id = ANY(${unitIds}::int[]) ORDER BY id FOR UPDATE`
    await assertUnitsFit(tx, unitIds, owner)
    await assertNotInRepairElsewhere(tx, unitIds, id)

    await tx.repairReceivedNote.update({
      where: { id },
      data: { status, cancelReason: null, cancelledBy: null, cancelledAt: null, modifiedBy: actor.id, modifiedAt: now },
    })
    await recordJobEvent(tx, { repairReceivedNoteId: id, repairId: repair?.id, action: "reopened", fromStatus: "cancelled", toStatus: status, reason }, actor)
  })
  return getRepairReceivedNote(id)
}

// ─── Helpers ───

type Tx = Prisma.TransactionClient
type Unit = Prisma.SerialItemGetPayload<{ select: typeof unitSelect }>

// A clock a little ahead on the user's computer isn't a time in the future.
const CLOCK_SLACK_MS = 5 * 60_000

/** When the item came in: the time given (not in the future), or now. */
function receivedTime(receivedAt: Date | undefined) {
  const now = new Date()
  if (!receivedAt) return now
  if (receivedAt.getTime() > now.getTime() + CLOCK_SLACK_MS) throw new BadRequestError("The item can't be received in the future")
  return receivedAt
}

async function assertTechnician(userId: string) {
  if (!(await isDropdownUser("TECHNICIAN", userId))) {
    throw new BadRequestError(`User ${userId} isn't a technician (Admin → Dropdowns, "Technician on repair received notes")`)
  }
}

/** The note's repair, locked (after the note), or null when it has none. */
async function lockRepairOf(tx: Tx, repairReceivedNoteId: number) {
  const [row] = await tx.$queryRaw<{ id: number }[]>`SELECT id FROM "Repair" WHERE "repairReceivedNoteId" = ${repairReceivedNoteId} FOR UPDATE`
  return row ? tx.repair.findUniqueOrThrow({ where: { id: row.id }, select: { id: true, repairNumber: true, status: true } }) : null
}

/** Locks the note row and returns it. */
async function lockNote(tx: Tx, id: number) {
  await tx.$executeRaw`SELECT 1 FROM "RepairReceivedNote" WHERE id = ${id} FOR UPDATE`
  const note = await tx.repairReceivedNote.findUnique({ where: { id } })
  if (!note || note.isDeleted) throw new NotFoundError("Repair received note", String(id))
  return note
}

/** The unit with this serial, or with an accessory of this serial (ignoring case); null when there is none. Also used by troubleshoots. */
export async function findUnitId(reader: Tx | typeof db, serialNumber: string) {
  const key = serialNumber.toUpperCase()
  const [row] = await reader.$queryRaw<{ id: number }[]>`
    SELECT s.id FROM "SerialItem" s WHERE NOT s."isDeleted" AND upper(s."serialNumber") = ${key}
    UNION
    SELECT a."serialItemId" AS id FROM "SerialItemAccessory" a WHERE NOT a."isDeleted" AND upper(a."serialNumber") = ${key}
    LIMIT 1`
  return row?.id ?? null
}

/** The unit as the API shows it: its invoice without the lines, and the warranty end of its product's line. */
function withWarranty({ invoice, productId, ...unit }: Unit) {
  const ends = (invoice?.items ?? []).filter((line) => line.productId === productId && line.warrantyEndsAt !== null).map((line) => line.warrantyEndsAt!)
  return {
    ...unit,
    invoice: invoice && { id: invoice.id, invoiceNumber: invoice.invoiceNumber, customer: invoice.customer },
    warrantyEndsAt: ends.length > 0 ? new Date(Math.max(...ends.map((end) => end.getTime()))) : null,
  }
}

/** Who a note's item belongs to: the note's customer and the invoice it was sold on. */
interface Owner {
  isNonGp: boolean
  customerId: string | null
  oldInvoiceId: number | null
}

/**
 * Refuses a unit that the note's customer didn't buy on the note's invoice (400): one not sold, sold to someone else, a
 * GP unit on a non-GP note, or one on another invoice. One note is about one invoice, so a GP note with a unit must
 * link the invoice it was sold on (Find the purchase sets both). The customer is always the buyer; someone else who
 * brings it in (an end user of a dealer's sale) is recorded as the requester.
 */
async function assertUnitsFit(tx: Tx, unitIds: number[], owner: Owner) {
  if (unitIds.length === 0) return
  const units = await tx.serialItem.findMany({ where: { id: { in: unitIds } }, select: saleSelect })
  for (const unit of units) {
    const problem =
      unitSaleProblem(unit, { buyerId: owner.customerId ?? undefined, invoiceId: owner.oldInvoiceId }) ??
      (owner.isNonGp
        ? `Serial ${unit.serialNumber} was sold by Gunda Power on invoice ${unit.invoice!.invoiceNumber}: take it in as a GP item, with that invoice's customer`
        : null) ??
      (owner.oldInvoiceId === null
        ? `Serial ${unit.serialNumber} was sold on invoice ${unit.invoice!.invoiceNumber}: find the purchase, so the note is for that invoice`
        : null)
    if (problem) throw new BadRequestError(problem)
  }
}

/** Refuses (409) a unit that is in for repair on another open note than `noteId` (null: a new note). */
async function assertNotInRepairElsewhere(tx: Tx, unitIds: readonly number[], noteId: number | null) {
  if (unitIds.length === 0) return
  const inRepair = await tx.repairReceivedNoteItem.findFirst({
    where: {
      serialItemId: { in: [...unitIds] },
      isDeleted: false,
      repairReceivedNote: { status: { in: OPEN_STATUSES }, isDeleted: false, ...(noteId !== null && { id: { not: noteId } }) },
    },
    select: { serialNumber: true, repairReceivedNote: { select: { repairReceivedNoteNumber: true } } },
  })
  if (inRepair) throw new ItemAlreadyInRepairError(inRepair.serialNumber!, inRepair.repairReceivedNote.repairReceivedNoteNumber)
}

// What assertUnitsFit needs to know of a unit's sale.
const saleSelect = {
  serialNumber: true,
  status: true,
  invoiceId: true,
  invoice: { select: { invoiceNumber: true, status: true, customerId: true } },
} satisfies Prisma.SerialItemSelect

/**
 * The rows to save for the items (`noteId`: the note being edited, null on create). A known serial links its unit, whose
 * product the item then is (400 if another product was picked); the unit must have been sold to the note's customer on
 * its invoice (assertUnitsFit) and must not be in for repair on another open note (409). A product's title and category
 * are copied into model and category.
 */
async function itemLines(tx: Tx, items: readonly RepairReceivedNoteItemInput[], noteId: number | null, owner: Owner) {
  const units = await Promise.all(items.map(async (item) => (item.serialNumber === null ? null : await findUnitId(tx, item.serialNumber))))
  const unitIds = [...new Set(units.filter((unitId) => unitId !== null))].toSorted((a, b) => a - b)
  if (unitIds.length > 0) await tx.$queryRaw`SELECT id FROM "SerialItem" WHERE id = ANY(${unitIds}::int[]) ORDER BY id FOR UPDATE`
  if (unitIds.length !== units.filter((unitId) => unitId !== null).length) throw new BadRequestError("The same unit is on two items")
  await assertUnitsFit(tx, unitIds, owner)
  const unitRows = await tx.serialItem.findMany({ where: { id: { in: unitIds } }, select: { id: true, serialNumber: true, productId: true } })

  await assertNotInRepairElsewhere(tx, unitIds, noteId)

  const productIds = [...new Set([...items.map((item) => item.productId), ...unitRows.map((unit) => unit.productId)].filter((productId) => productId !== null))]
  const products = await tx.product.findMany({
    where: { id: { in: productIds } },
    select: { id: true, sku: true, title: true, isDeleted: true, category: { select: { name: true } } },
  })

  return items.map((item, index) => {
    const unit = unitRows.find((row) => row.id === units[index]) ?? null
    if (unit && item.productId !== null && item.productId !== unit.productId) {
      const sku = products.find((product) => product.id === unit.productId)?.sku ?? unit.productId
      throw new BadRequestError(`Serial ${unit.serialNumber} is a ${sku}, not the product picked`)
    }
    const productId = unit?.productId ?? item.productId
    if (productId === null && item.model === null) {
      throw new BadRequestError(`Serial ${item.serialNumber} isn't a unit the system knows: pick the product or type the model`)
    }
    const product = productId === null ? null : products.find((row) => row.id === productId)
    // A unit's product is what it is, even if deleted since; a product picked by hand must be a current one.
    if (productId !== null && (!product || (!unit && product.isDeleted))) throw new BadRequestError(`Product ${productId} doesn't exist or is deleted`)
    return {
      lineNo: index + 1,
      productId,
      model: product ? product.title : item.model!,
      category: product ? product.category.name : item.category,
      serialItemId: unit?.id ?? null,
      serialNumber: unit?.serialNumber ?? item.serialNumber,
      accessoriesReceived: item.accessoriesReceived,
    }
  })
}
