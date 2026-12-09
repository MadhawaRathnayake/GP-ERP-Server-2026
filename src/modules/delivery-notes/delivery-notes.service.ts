import type { Prisma } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { BadRequestError, NotFoundError } from "#http/errors.js"
import { paginate } from "#http/pagination.js"
import type { Actor } from "#security/auth.plugin.js"
import { dropdownUsers, isDropdownUser } from "#modules/dropdowns/dropdowns.service.js"
import { quantitiesByProduct } from "#modules/invoices/invoices.rules.js"
import { isDraftNumber, nextDocumentNumber } from "#modules/numbers/numbers.service.js"
import { searchWords } from "#modules/quotations/quotations.schema.js"
import { NotEnoughStockError } from "#modules/stock/stock.errors.js"
import { issue } from "#modules/stock/stock.service.js"
import { InvoiceStockOnTransferError } from "#modules/stock-transfers/stock-transfers.errors.js"
import { invoiceStockOnTransfers } from "#modules/stock-transfers/stock-transfers.service.js"
import { pickedWarehouse } from "#modules/warehouses/warehouses.service.js"
import { issueWarrantyClaim, lockClaimOfInvoice } from "#modules/warranty-invoices/warranty-invoices.service.js"
import {
  DeliveryNoteNotDraftError,
  DeliveryNoteWarehouseRequiredError,
  ItemVerifierRequiredError,
  SameVerifierAndIssuerError,
  UnitsNotInWarehouseError,
} from "./delivery-notes.errors.js"
import type { ListDeliveryNotesQuery, SetItemVerifierBody } from "./delivery-notes.schema.js"

// A note is made as a draft when a sales or warranty invoice is finalized, and cancelled with it (invoices.service.ts).
// Here: a draft gets its item verifier and the warehouse the goods leave from (both can be changed while it's a draft),
// then its item issuer, a different user, which issues it. The users come from their dropdowns (Admin → Dropdowns).
// Issuing takes the invoice's goods (sold and committed when it was finalized) out of that warehouse; a warranty claim's
// invoice's note also issues its claim (modules/warranty-invoices).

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
  if (!(await isDropdownUser("ITEM_VERIFIER", userId))) {
    throw new BadRequestError(`User ${userId} isn't one of the item verifiers (Admin → Dropdowns)`)
  }
  await db.$transaction(async (tx) => {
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
  if (!(await isDropdownUser("ITEM_ISSUER", userId))) {
    throw new BadRequestError(`User ${userId} isn't one of the item issuers (Admin → Dropdowns)`)
  }
  await db.$transaction(async (tx) => {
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

type Warehouse = Awaited<ReturnType<typeof pickedWarehouse>>

/**
 * The invoice's goods leave the warehouse (on hand and committed go down), and its sold units with them (they're no
 * longer in any warehouse). Refused when the warehouse doesn't hold enough, or a unit isn't in it.
 */
async function takeGoodsOut(tx: Prisma.TransactionClient, invoiceId: number, deliveryNoteNumber: string, warehouse: Warehouse, actor: Actor) {
  const { goods, units } = await assertHoldsGoods(tx, invoiceId, warehouse)
  await issue(tx, warehouse.id, goods, { invoiceId, reference: deliveryNoteNumber, remarks: "Delivery note issued" }, actor)
  if (units.length > 0) {
    await tx.serialItem.updateMany({
      where: { id: { in: units.map((unit) => unit.id) } },
      data: { warehouseId: null, modifiedBy: actor.id, modifiedAt: new Date() },
    })
  }
}

/**
 * Refuses while some of the invoice's goods are on a stock transfer (409 INVOICE_STOCK_ON_TRANSFER), and a warehouse
 * that doesn't hold them: free stock for every product (409 NOT_ENOUGH_STOCK) and every
 * unit sold on it (409 UNITS_NOT_IN_WAREHOUSE). Returns the goods per product and the units.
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

  const units = await tx.serialItem.findMany({ where: { invoiceId, status: "sold", isDeleted: false }, select: { id: true, serialNumber: true, warehouseId: true } })
  const elsewhere = units.filter((unit) => unit.warehouseId !== warehouse.id)
  if (elsewhere.length > 0) throw new UnitsNotInWarehouseError(elsewhere.map((unit) => unit.serialNumber), warehouse.name)
  return { goods, units }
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
