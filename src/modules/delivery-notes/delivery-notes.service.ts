import type { Prisma } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { BadRequestError, NotFoundError } from "#http/errors.js"
import { paginate } from "#http/pagination.js"
import type { Actor } from "#security/auth.plugin.js"
import { dropdownUsers, isDropdownUser } from "#modules/dropdowns/dropdowns.service.js"
import { quantitiesByProduct } from "#modules/invoices/invoices.rules.js"
import { isDraftNumber, nextDocumentNumber } from "#modules/numbers/numbers.service.js"
import { searchWords } from "#modules/quotations/quotations.schema.js"
import { issue, mainWarehouseId } from "#modules/stock/stock.service.js"
import { DeliveryNoteNotDraftError, ItemVerifierRequiredError, SameVerifierAndIssuerError, UnitsNotInWarehouseError } from "./delivery-notes.errors.js"
import type { ListDeliveryNotesQuery } from "./delivery-notes.schema.js"

// A note is made as a draft when a sales or warranty invoice is finalized, and cancelled with it (invoices.service.ts).
// Here: a draft gets its item verifier (which can be changed while it's a draft), then its item issuer, a different
// user, which issues it. Both come from their dropdowns (Admin → Dropdowns). Issuing takes the invoice's goods (sold
// and committed when it was finalized) out of the warehouse: Main, until step 5c of docs/plans/warehouses.md lets the
// verifier pick it.

const person = { select: { id: true, name: true } } as const

const summaryInclude = {
  invoice: {
    select: {
      id: true,
      invoiceNumber: true,
      type: true,
      deliveryLocation: true,
      finalizedAt: true,
      customer: { select: { id: true, code: true, name: true } },
    },
  },
  itemVerifier: person,
  itemIssuer: person,
} satisfies Prisma.DeliveryNoteInclude

const detailInclude = {
  ...summaryInclude,
  invoice: {
    select: {
      ...summaryInclude.invoice.select,
      customer: {
        select: {
          id: true,
          code: true,
          name: true,
          email: true,
          phones: true,
          houseNumber: true,
          street: true,
          city: true,
          district: true,
          country: true,
        },
      },
      items: {
        where: { isDeleted: false },
        orderBy: { lineNo: "asc" },
        select: {
          lineNo: true,
          productId: true,
          description: true,
          quantity: true,
          warrantyMonths: true,
          warrantyEndsAt: true,
          product: { select: { sku: true, title: true, imageUrl: true } },
        },
      },
      serialPicks: {
        where: { releasedAt: null, isDeleted: false },
        orderBy: { id: "asc" },
        select: {
          productId: true,
          serialItem: {
            select: {
              id: true,
              serialNumber: true,
              palletNumber: true,
              accessories: { where: { isDeleted: false }, select: { serialNumber: true, accessory: { select: { name: true } } } },
            },
          },
        },
      },
    },
  },
  creator: person,
} satisfies Prisma.DeliveryNoteInclude

export function listDeliveryNotes({ q, since, status, invoiceId, ...page }: ListDeliveryNotesQuery) {
  const where: Prisma.DeliveryNoteWhereInput = {
    AND: [
      // Every word must match one of these.
      ...searchWords(q).map((word) => {
        const contains = { contains: word, mode: "insensitive" as const }
        return {
          OR: [
            { deliveryNoteNumber: contains },
            { invoice: { invoiceNumber: contains } },
            { invoice: { customer: { code: contains } } },
            { invoice: { customer: { name: contains } } },
          ],
        }
      }),
      // A draft still needs someone, so it stays in a list however old it is.
      since ? { OR: [{ createdAt: { gte: since } }, { status: "draft" }] } : {},
    ],
    ...(status && { status }),
    ...(invoiceId && { invoiceId }),
    isDeleted: false,
  }
  return paginate(
    page,
    (args) => db.deliveryNote.findMany({ where, include: summaryInclude, orderBy: { id: "desc" }, ...args }),
    () => db.deliveryNote.count({ where }),
  )
}

/** List rows of just these delivery notes, e.g. the ones a live `deliveryNote` event named. */
export function listDeliveryNotesByIds(ids: number[]) {
  return db.deliveryNote.findMany({ where: { id: { in: ids }, isDeleted: false }, include: summaryInclude, orderBy: { id: "desc" } })
}

export async function getDeliveryNote(id: number) {
  const note = await db.deliveryNote.findUnique({ where: { id }, include: detailInclude })
  if (!note) throw new NotFoundError("Delivery note", String(id))
  return note
}

/** The users who can be picked as a note's item verifier / item issuer (Admin → Dropdowns). */
export const listItemVerifiers = () => dropdownUsers("ITEM_VERIFIER")
export const listItemIssuers = () => dropdownUsers("ITEM_ISSUER")

/** Sets or changes the item verifier of a draft. */
export async function setItemVerifier(id: number, userId: string, actor: Actor) {
  if (!(await isDropdownUser("ITEM_VERIFIER", userId))) {
    throw new BadRequestError(`User ${userId} isn't one of the item verifiers (Admin → Dropdowns)`)
  }
  // Only while it's a draft; the condition is in the update, so it can't race with issuing.
  const { count } = await db.deliveryNote.updateMany({
    where: { id, status: "draft" },
    data: { itemVerifierId: userId, modifiedBy: actor.id, modifiedAt: new Date() },
  })
  if (count === 0) await refuse(id)
  return getDeliveryNote(id)
}

/**
 * Adds the item issuer, a different user from the verifier, which issues the note: the invoice's goods and units leave
 * the warehouse. Refused when the warehouse doesn't hold them.
 */
export async function setItemIssuer(id: number, userId: string, actor: Actor) {
  if (!(await isDropdownUser("ITEM_ISSUER", userId))) {
    throw new BadRequestError(`User ${userId} isn't one of the item issuers (Admin → Dropdowns)`)
  }
  await db.$transaction(async (tx) => {
    const note = await tx.deliveryNote.findUnique({ where: { id }, select: { deliveryNoteNumber: true, branchId: true, invoiceId: true } })
    if (!note) throw new NotFoundError("Delivery note", String(id))
    // The invoice is locked first, as cancelling it does, so a note can't be issued while its invoice is being cancelled.
    await tx.$executeRaw`SELECT 1 FROM "Invoice" WHERE id = ${note.invoiceId} FOR UPDATE`
    // Issuing gives a draft number (DN26DEC01000004-draft) its final one, in the note's branch; a note made before the
    // new numbers keeps its GPDN- number. If the note is refused below, the rollback gives the number back.
    const deliveryNoteNumber = isDraftNumber(note.deliveryNoteNumber) ? await nextDocumentNumber(tx, "DN", note.branchId) : note.deliveryNoteNumber
    const warehouseId = await mainWarehouseId(tx)
    const now = new Date()
    // `not: userId` also leaves out a note with no verifier (NULL <> x isn't true), so refuse() says which rule failed.
    const { count } = await tx.deliveryNote.updateMany({
      where: { id, status: "draft", itemVerifierId: { not: userId } },
      data: { deliveryNoteNumber, warehouseId, itemIssuerId: userId, status: "issued", issuedAt: now, modifiedBy: actor.id, modifiedAt: now },
    })
    if (count === 0) await refuse(id)
    await takeGoodsOut(tx, note.invoiceId, deliveryNoteNumber, warehouseId, actor)
  })
  return getDeliveryNote(id)
}

/**
 * The invoice's goods leave the warehouse (on hand and committed go down), and its sold units with them (they're no
 * longer in any warehouse). Refused when the warehouse doesn't hold enough, or a unit isn't in it.
 */
async function takeGoodsOut(tx: Prisma.TransactionClient, invoiceId: number, deliveryNoteNumber: string, warehouseId: number, actor: Actor) {
  const items = await tx.invoiceItem.findMany({ where: { invoiceId, isDeleted: false }, select: { productId: true, quantity: true } })
  await issue(tx, warehouseId, quantitiesByProduct(items), { invoiceId, reference: deliveryNoteNumber, remarks: "Delivery note issued" }, actor)

  const units = await tx.serialItem.findMany({ where: { invoiceId, status: "sold", isDeleted: false }, select: { id: true, serialNumber: true, warehouseId: true } })
  const elsewhere = units.filter((unit) => unit.warehouseId !== warehouseId)
  if (elsewhere.length > 0) {
    const warehouse = await tx.warehouse.findUniqueOrThrow({ where: { id: warehouseId }, select: { name: true } })
    throw new UnitsNotInWarehouseError(elsewhere.map((unit) => unit.serialNumber), warehouse.name)
  }
  if (units.length > 0) {
    await tx.serialItem.updateMany({
      where: { id: { in: units.map((unit) => unit.id) } },
      data: { warehouseId: null, modifiedBy: actor.id, modifiedAt: new Date() },
    })
  }
}

/** Throws the reason a conditional update changed nothing. */
async function refuse(id: number): Promise<never> {
  const note = await db.deliveryNote.findUnique({ where: { id }, select: { status: true, itemVerifierId: true } })
  if (!note) throw new NotFoundError("Delivery note", String(id))
  if (note.status !== "draft") throw new DeliveryNoteNotDraftError(id)
  if (!note.itemVerifierId) throw new ItemVerifierRequiredError(id)
  throw new SameVerifierAndIssuerError()
}
