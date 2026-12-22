import type { Prisma } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { BadRequestError, NotFoundError } from "#http/errors.js"
import { paginate, searchWords } from "#http/pagination.js"
import type { Actor } from "#security/auth.plugin.js"
import { dropdownUsers, isDropdownUser } from "#modules/admin/dropdowns/dropdowns.service.js"
import { quantitiesByProduct } from "#modules/sales/invoices/invoices.rules.js"
import { isDraftNumber, nextDocumentNumber } from "#modules/system/numbers/numbers.service.js"
import { unitsLeftTheCompany } from "#modules/warehouse/serial-items/serial-items.service.units.js"
import { NotEnoughStockError } from "#modules/warehouse/stock/stock.errors.js"
import { issue } from "#modules/warehouse/stock/stock.service.js"
import { InvoiceStockOnTransferError } from "#modules/warehouse/stock-transfers/stock-transfers.errors.js"
import { invoiceStockOnTransfers } from "#modules/warehouse/stock-transfers/stock-transfers.service.js"
import { pickedWarehouse } from "#modules/warehouse/warehouses/warehouses.service.js"
import { issueWarrantyClaim, lockClaimOfInvoice } from "#modules/after-sales/warranty-invoices/warranty-invoices.service.js"
import {
  DeliveryNoteCancelledError,
  DeliveryNoteMovedGoodsError,
  DeliveryNoteNotDraftError,
  DeliveryNoteNotIssuedError,
  DeliveryNoteWarehouseRequiredError,
  ItemVerifierRequiredError,
  SameVerifierAndIssuerError,
  WarrantyDeliveryNoteError,
} from "./delivery-notes.errors.js"
import type { ListDeliveryNotesQuery, SetDispatchBody, SetItemVerifierBody } from "./delivery-notes.schema.js"

// A note is made as a draft when a sales or warranty invoice is finalized (invoices.service.ts). Here: a draft gets its
// item verifier and the warehouse the goods leave from (both can be changed while it's a draft), then its item issuer,
// a different user, which issues it. The users come from their dropdowns (Admin → Dropdowns).
// Issuing takes the invoice's goods (sold and committed when it was finalized) out of that warehouse; a warranty claim's
// invoice's note also issues its claim (modules/after-sales/warranty-invoices). An issued note then gets its dispatch
// date and delivery method (changeable until delivered) and is confirmed delivered, as in the old system; neither moves
// stock. A draft with a mistake is cancelled: nothing moves (the invoice keeps its stock committed) and the invoice may
// get a new note. An issued or delivered note moved goods and is never cancelled (docs/decisions/document-lifecycles.md).

const person = { select: { id: true, name: true } } as const

const summaryInclude = {
  invoice: {
    select: {
      id: true,
      invoiceNumber: true,
      type: true,
      warrantyClaimId: true,
      deliveryLocation: true,
      finalizedAt: true,
      customer: { select: { id: true, code: true, name: true } },
    },
  },
  itemVerifier: person,
  itemIssuer: person,
  deliveredBy: person,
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
              warehouseId: true,
              accessories: { where: { isDeleted: false }, select: { serialNumber: true, accessory: { select: { name: true } } } },
            },
          },
        },
      },
    },
  },
  creator: person,
  canceller: person,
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

/**
 * Sets or changes the item verifier of a draft and the warehouse its goods leave from. Refused when that warehouse
 * doesn't hold them (the issue checks again, as stock may move meanwhile).
 */
export async function setItemVerifier(id: number, { userId, warehouseId }: SetItemVerifierBody, actor: Actor) {
  await db.$transaction(async (tx) => {
    // Inside the transaction, so an admin can't remove the user from the dropdown while this note is saved.
    if (!(await isDropdownUser("ITEM_VERIFIER", userId, tx))) {
      throw new BadRequestError(`User ${userId} isn't one of the item verifiers (Admin → Dropdowns)`)
    }
    // First, so an unknown or deleted warehouse is a 400, not a failed foreign key.
    const warehouse = await pickedWarehouse(tx, warehouseId)
    // Only while it's a draft; the condition is in the update, so it can't race with issuing.
    const { count } = await tx.deliveryNote.updateMany({
      where: { id, status: "draft" },
      data: { itemVerifierId: userId, warehouseId, modifiedBy: actor.id, modifiedAt: new Date() },
    })
    if (count === 0) await refuse(id)
    const { invoiceId } = await tx.deliveryNote.findUniqueOrThrow({ where: { id }, select: { invoiceId: true } })
    await assertHoldsGoods(tx, invoiceId, warehouse)
  })
  return getDeliveryNote(id)
}

/**
 * Adds the item issuer, which issues the note: the invoice's goods and units leave the note's warehouse. The issuer must
 * be a different user from the verifier where that warehouse says so (Warehouse.separateVerifierAndIssuer). Refused when
 * the warehouse doesn't hold the goods.
 */
export async function setItemIssuer(id: number, userId: string, actor: Actor) {
  await db.$transaction(async (tx) => {
    // Inside the transaction, so an admin can't remove the user from the dropdown while this note is saved.
    if (!(await isDropdownUser("ITEM_ISSUER", userId, tx))) {
      throw new BadRequestError(`User ${userId} isn't one of the item issuers (Admin → Dropdowns)`)
    }
    const note = await tx.deliveryNote.findUnique({ where: { id }, select: { deliveryNoteNumber: true, branchId: true, invoiceId: true } })
    if (!note) throw new NotFoundError("Delivery note", String(id))
    // A warranty claim is locked before its invoice, as the warranty invoice's own actions do.
    const claimId = await lockClaimOfInvoice(tx, note.invoiceId)
    // The invoice is locked first, as cancelling it does, so a note can't be issued while its invoice is being cancelled.
    await tx.$executeRaw`SELECT 1 FROM "Invoice" WHERE id = ${note.invoiceId} FOR UPDATE`
    // Issuing gives a draft number (DN26DEC01000004-draft) its final one, in the note's branch; a note made before the
    // new numbers keeps its GPDN- number. If the note is refused below, the rollback gives the number back.
    const deliveryNoteNumber = isDraftNumber(note.deliveryNoteNumber) ? await nextDocumentNumber(tx, "DN", note.branchId) : note.deliveryNoteNumber
    // The note is locked (after its invoice, as cancelling does), so its verifier can't change its warehouse until it is
    // issued: the rule read here is the one of the warehouse the goods leave from.
    const [{ warehouseId }] = await tx.$queryRaw<[{ warehouseId: number | null }]>`
      SELECT "warehouseId" FROM "DeliveryNote" WHERE id = ${id} FOR UPDATE`
    const rule = warehouseId === null ? null : await tx.warehouse.findUnique({ where: { id: warehouseId }, select: { separateVerifierAndIssuer: true } })
    // A missing warehouse keeps the strict rule; the note is refused for it below anyway.
    const separate = rule?.separateVerifierAndIssuer ?? true
    const now = new Date()
    // Both leave out a note with no verifier (NULL <> x isn't true), so refuse() says which rule failed.
    const { count } = await tx.deliveryNote.updateMany({
      where: { id, status: "draft", itemVerifierId: separate ? { not: userId } : { not: null }, warehouseId: { not: null } },
      data: { deliveryNoteNumber, itemIssuerId: userId, status: "issued", issuedAt: now, modifiedBy: actor.id, modifiedAt: now },
    })
    if (count === 0) await refuse(id)
    await takeGoodsOut(tx, note.invoiceId, deliveryNoteNumber, await pickedWarehouse(tx, warehouseId!), actor)
    if (claimId !== null) await issueWarrantyClaim(tx, claimId, note.invoiceId, deliveryNoteNumber, actor)
  })
  return getDeliveryNote(id)
}

/** Cancels a draft note with the reason. Nothing moves: the invoice keeps its stock committed and may get a new note. */
export async function cancelDeliveryNote(id: number, reason: string, actor: Actor) {
  await db.$transaction(async (tx) => {
    const note = await tx.deliveryNote.findUnique({ where: { id }, select: { deliveryNoteNumber: true, invoiceId: true } })
    if (!note) throw new NotFoundError("Delivery note", String(id))
    // The invoice first, as issuing the note and cancelling the invoice lock it.
    await tx.$executeRaw`SELECT 1 FROM "Invoice" WHERE id = ${note.invoiceId} FOR UPDATE`
    await tx.$executeRaw`SELECT 1 FROM "DeliveryNote" WHERE id = ${id} FOR UPDATE`
    const locked = await tx.deliveryNote.findUniqueOrThrow({ where: { id }, select: { status: true, invoice: { select: { warrantyClaimId: true } } } })
    if (locked.status === "cancelled") throw new DeliveryNoteCancelledError(note.deliveryNoteNumber)
    if (locked.status !== "draft") throw new DeliveryNoteMovedGoodsError(note.deliveryNoteNumber)
    if (locked.invoice.warrantyClaimId !== null) throw new WarrantyDeliveryNoteError(note.deliveryNoteNumber)
    const now = new Date()
    await tx.deliveryNote.update({
      where: { id },
      data: { status: "cancelled", cancelReason: reason, cancelledBy: actor.id, cancelledAt: now, modifiedBy: actor.id, modifiedAt: now },
    })
  })
  return getDeliveryNote(id)
}

// A typed day far from today is a mistake (a wrong year); the old system took any.
const DISPATCH_RANGE_DAYS = 366

/** Sets or changes the dispatch date and delivery method of an issued note. */
export async function setDispatch(id: number, { dispatchDate, deliveryMethod }: SetDispatchBody, actor: Actor) {
  const days = Math.abs(dispatchDate.getTime() - Date.now()) / 86_400_000
  if (days > DISPATCH_RANGE_DAYS) throw new BadRequestError("The dispatch date must be within a year of today")
  // The condition is in the update, so it can't race with confirming delivered or cancelling.
  const { count } = await db.deliveryNote.updateMany({
    where: { id, status: "issued" },
    data: { dispatchDate, deliveryMethod, modifiedBy: actor.id, modifiedAt: new Date() },
  })
  if (count === 0) await refuseNotIssued(id)
  return getDeliveryNote(id)
}

/** Confirms an issued note delivered. No stock moves: the goods left when it was issued. */
export async function confirmDelivered(id: number, actor: Actor) {
  const now = new Date()
  const { count } = await db.deliveryNote.updateMany({
    where: { id, status: "issued" },
    data: { status: "delivered", deliveredAt: now, deliveredById: actor.id, modifiedBy: actor.id, modifiedAt: now },
  })
  if (count === 0) await refuseNotIssued(id)
  return getDeliveryNote(id)
}

async function refuseNotIssued(id: number): Promise<never> {
  const note = await db.deliveryNote.findUnique({ where: { id }, select: { status: true } })
  if (!note) throw new NotFoundError("Delivery note", String(id))
  throw new DeliveryNoteNotIssuedError(id, note.status)
}

type Warehouse = Awaited<ReturnType<typeof pickedWarehouse>>

/**
 * The invoice's goods leave the warehouse (on hand and committed go down), and its sold units leave the company with
 * them. Refused when the warehouse doesn't hold enough.
 */
async function takeGoodsOut(tx: Prisma.TransactionClient, invoiceId: number, deliveryNoteNumber: string, warehouse: Warehouse, actor: Actor) {
  const goods = await assertHoldsGoods(tx, invoiceId, warehouse)
  await issue(tx, warehouse.id, goods, { invoiceId, reference: deliveryNoteNumber, remarks: "Delivery note issued" }, actor)
  await unitsLeftTheCompany(tx, invoiceId, actor)
}

/**
 * Refuses while some of the invoice's goods are on a stock transfer (409 INVOICE_STOCK_ON_TRANSFER), and a warehouse
 * that doesn't hold them as free stock (409 NOT_ENOUGH_STOCK). Where its units were scanned doesn't matter: stock is
 * counted per warehouse, units aren't (docs/plans/serial-numbers.md §C). Returns the goods per product.
 */
async function assertHoldsGoods(tx: Prisma.TransactionClient, invoiceId: number, warehouse: Warehouse) {
  const onTransfers = await invoiceStockOnTransfers(tx, invoiceId)
  if (onTransfers.length > 0) throw new InvoiceStockOnTransferError(onTransfers)
  const items = await tx.invoiceItem.findMany({ where: { invoiceId, isDeleted: false }, select: { productId: true, quantity: true } })
  const goods = quantitiesByProduct(items)
  const products = await tx.product.findMany({
    where: { id: { in: goods.map((line) => line.productId) } },
    select: { id: true, sku: true, stockLevels: { where: { warehouseId: warehouse.id }, select: { onHand: true, reserved: true } } },
  })
  // Only free stock may leave: what is reserved there is on a stock transfer.
  const shortfalls = goods.flatMap(({ productId, quantity }) => {
    const product = products.find((row) => row.id === productId)!
    const level = product.stockLevels[0]
    const free = (level?.onHand ?? 0) - (level?.reserved ?? 0)
    return free >= quantity ? [] : [{ productId, sku: product.sku, figure: `free in ${warehouse.name} (on hand − reserved)`, has: free, needed: quantity }]
  })
  if (shortfalls.length > 0) throw new NotEnoughStockError(shortfalls)
  return goods
}

/** Throws the reason a conditional update changed nothing. */
async function refuse(id: number): Promise<never> {
  const note = await db.deliveryNote.findUnique({
    where: { id },
    select: { status: true, itemVerifierId: true, warehouseId: true, warehouse: { select: { name: true } } },
  })
  if (!note) throw new NotFoundError("Delivery note", String(id))
  if (note.status !== "draft") throw new DeliveryNoteNotDraftError(id)
  if (!note.itemVerifierId) throw new ItemVerifierRequiredError(id)
  if (note.warehouseId === null) throw new DeliveryNoteWarehouseRequiredError(id)
  throw new SameVerifierAndIssuerError(note.warehouse?.name ?? `warehouse ${note.warehouseId}`)
}
