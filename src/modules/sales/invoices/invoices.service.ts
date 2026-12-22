import type { Prisma } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { BadRequestError, ForbiddenError, NotFoundError } from "#http/errors.js"
import { paginate, searchWords } from "#http/pagination.js"
import type { Actor } from "#security/auth.plugin.js"
import type { PermissionKey } from "#security/permissions.js"
import { dropdownUsers, isDropdownUser } from "#modules/admin/dropdowns/dropdowns.service.js"
import { isApprovalRequired, listApprovals, recordApproval } from "#modules/admin/approvals/approvals.service.js"
import { nextDocumentNumber } from "#modules/system/numbers/numbers.service.js"
import { checkExpectedTotal } from "#money/cents.js"
import { getSettings, today } from "#modules/admin/settings/settings.service.js"
import {
  DeliveryNoteExistsError,
  DeliveryNoteNotCancelledError,
  InvoiceCancelRequestedError,
  InvoiceCancelledError,
  InvoiceExistsError,
  InvoiceImportedError,
  InvoiceNotDraftError,
  InvoiceNotFinalizedError,
  ItemPreparerRequiredError,
  NoCancelRequestError,
  NotCancelRequesterError,
  QuotationNotConfirmedError,
  RepairInvoiceError,
  WarrantyInvoiceError,
} from "./invoices.errors.js"
import { buildLines, quotationVat, settingsVat, trackingTypesOnDraft } from "./invoices.service.lines.js"
import { addMonths, assertPayment, cancelledInvoiceStatuses, cancelledStatusOf, editableStatuses, sameGoods } from "./invoices.rules.js"
import { assertSerialsScanned, backToDraft, releasePicksBeyondLines } from "./invoices.service.serials.js"
import { assertStock, cancelSaleStock, finalizeStock } from "./invoices.service.stock.js"
import type { CreateDirectInvoiceBody, CreateInvoiceBody, ListInvoicesQuery, UpdateInvoiceBody } from "./invoices.schema.js"
import { documentMadeWith } from "#http/requestKey.js"

// A sales invoice is made as a draft from a confirmed quotation (or, with INVOICES.CREATE_DIRECT, without one). The
// header is the quotation's; the lines start as the quotation's and are priced like quotation lines
// (#money/lineAmounts.ts), with the current product cost and VAT rate, so the invoice keeps its own prices next to the
// quotation's. Statuses and cancels follow docs/decisions/document-lifecycles.md: a draft becomes prepared when its item
// preparer is added (every serial-tracked unit scanned); both can be edited. Finalizing numbers it and commits its stock
// (sold, no longer available, still on the shelf until its delivery note is issued) and makes its draft delivery note
// (modules/sales/delivery-notes), whose issuing takes the goods out of the warehouse. Cancelling never changes the
// quotation; a finalized invoice is cancelled only once its delivery note is (a draft one: the goods never left), which
// gives its committed stock back. Nothing can be invoiced beyond the available stock.
// Imported old service and warranty invoices are listed and read here too, but never changed (isImported).
//
// Serial-tracked lines need a scanned unit for every unit before finalizing, quantity-tracked ones may have some
// (invoices.service.serials.ts); finalizing sells them and starts each line's warranty. A repair invoice (repairId) is an invoice too, but it moves no stock and its
// job's statuses move with it, so it has its own list and actions (modules/after-sales/repair-invoices): these refuse it (409
// REPAIR_INVOICE) and leave it out. So is a warranty claim's invoice (warrantyClaimId, modules/after-sales/warranty-invoices,
// 409 WARRANTY_INVOICE): it moves stock through finalizeStock and its own cancelStock (invoices.service.stock.ts).

const summaryInclude = {
  quotation: { select: { id: true, quotationNumber: true } },
  customer: { select: { id: true, code: true, name: true } },
  salesManager: { select: { id: true, name: true } },
} satisfies Prisma.InvoiceInclude

const person = { select: { id: true, name: true } } as const

// The detail also carries what the printed invoice shows, and the quotation's figures to compare the prices with.
const detailInclude = {
  ...summaryInclude,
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
      vatNumber: true,
      tinNumber: true,
    },
  },
  items: {
    where: { isDeleted: false },
    orderBy: { lineNo: "asc" },
    include: { product: { select: { sku: true, title: true, description: true, imageUrl: true, warrantyMonths: true, trackingType: true } } },
  },
  // The units scanned for the serial-tracked lines (picked on the draft, sold once finalized).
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
  quotation: {
    select: {
      id: true,
      quotationNumber: true,
      status: true,
      grandTotal: true,
      vatMethod: true,
      createdAt: true,
      items: {
        where: { isDeleted: false },
        orderBy: { lineNo: "asc" },
        select: { productId: true, quantity: true, unitPrice: true, unitCost: true, discountAmount: true, lineTotal: true, taxRate: true },
      },
    },
  },
  deliveryNotes: { orderBy: { id: "desc" }, select: { id: true, deliveryNoteNumber: true, status: true } },
  creator: person,
  finalizer: person,
  canceller: person,
  cancelRequester: person,
  itemPreparer: person,
} satisfies Prisma.InvoiceInclude

export function listInvoices({ q, since, status, type, customerId, quotationId, cancelRequested, ...page }: ListInvoicesQuery) {
  const where: Prisma.InvoiceWhereInput = {
    AND: [
      // Every word must match one of these.
      ...searchWords(q).map((word) => {
        const contains = { contains: word, mode: "insensitive" as const }
        return {
          OR: [
            { invoiceNumber: contains },
            { draftNumber: contains },
            { quotation: { is: { quotationNumber: contains } } },
            { customer: { code: contains } },
            { customer: { name: contains } },
          ],
        }
      }),
      // A draft or a cancel request still needs someone, so it stays in a list however old it is.
      since
        ? { OR: [{ createdAt: { gte: since } }, { status: { in: editableStatuses } }, { cancelRequestedAt: { not: null }, status: { notIn: cancelledInvoiceStatuses } }] }
        : {},
      cancelRequested ? { cancelRequestedAt: { not: null }, status: { notIn: cancelledInvoiceStatuses } } : {},
    ],
    ...(status && { status }),
    ...(type && { type }),
    ...(customerId && { customerId }),
    ...(quotationId && { quotationId }),
    repairId: null, // repair invoices have their own list (GET /repair-invoices)
    warrantyClaimId: null, // and so have warranty claims' invoices (GET /warranty-invoices)
    isDeleted: false,
  }
  return paginate(
    page,
    (args) => db.invoice.findMany({ where, include: summaryInclude, orderBy: { id: "desc" }, ...args }),
    () => db.invoice.count({ where }),
  )
}

/** List rows of just these invoices, e.g. the ones a live `invoice` event named. */
export function listInvoicesByIds(ids: number[]) {
  return db.invoice.findMany({
    where: { id: { in: ids }, repairId: null, warrantyClaimId: null, isDeleted: false },
    include: summaryInclude,
    orderBy: { id: "desc" },
  })
}

export async function getInvoice(id: number) {
  const invoice = await db.invoice.findUnique({ where: { id }, include: detailInclude })
  if (!invoice) throw new NotFoundError("Invoice", String(id))
  // They have pages of their own: the code tells a link that knows only the invoice's id (a unit's, a claim's old
  // invoice) which one to open.
  if (invoice.repairId !== null) throw new RepairInvoiceError(id)
  if (invoice.warrantyClaimId !== null) throw new WarrantyInvoiceError(id)
  const { deliveryNotes, ...rest } = invoice
  return { ...rest, deliveryNote: deliveryNotes[0] ?? null, cancelApprovals: await listApprovals(CANCEL_SCREEN, id) }
}

/** The users who can be picked as the sales manager of an invoice made without a quotation (Admin → Dropdowns). */
export const listSalesManagers = () => dropdownUsers("SALES_MANAGER")

export async function createInvoice({ quotationId, items, expectedGrandTotal, ...data }: CreateInvoiceBody, actor: Actor, requestKey?: string) {
  const settings = await getSettings()

  const { id } = await db.$transaction(async (tx) => {
    const made = await documentMadeWith(tx, "Invoice", requestKey)
    if (made) return { id: made }
    // Locks the quotation, so two invoices for it can't be made at once (the partial unique index also stops that),
    // and its VAT rates can't change while the invoice's lines are worked out from them.
    await tx.$executeRaw`SELECT 1 FROM "Quotation" WHERE id = ${quotationId} FOR UPDATE`
    const quotation = await tx.quotation.findUnique({ where: { id: quotationId } })
    if (!quotation || quotation.isDeleted) throw new NotFoundError("Quotation", String(quotationId))
    const live = await tx.invoice.findFirst({ where: { quotationId, status: { notIn: cancelledInvoiceStatuses } }, select: { id: true } })
    if (live || quotation.status === "invoiceCreated") throw new InvoiceExistsError(quotationId)
    if (quotation.status !== "paymentConfirmed" && quotation.status !== "creditConfirmed") {
      throw new QuotationNotConfirmedError(quotationId)
    }
    const { lines, totals } = await buildLines(tx, items, await quotationVat(tx, quotationId, settings))
    checkExpectedTotal("invoice", expectedGrandTotal, { lines, totals })
    await assertStock(lines, tx)

    const invoice = await tx.invoice.create({
      data: {
        ...data,
        draftNumber: await nextDocumentNumber(tx, "IN", actor.branchId, { draft: true }),
        requestKey,
        quotationId,
        salesOrderId: quotation.salesOrderId,
        customerId: quotation.customerId,
        salesManagerId: quotation.salesManagerId,
        deliveryLocation: quotation.deliveryLocation,
        ...totals,
        branchId: actor.branchId,
        createdBy: actor.id,
      },
    })
    await tx.invoiceItem.createMany({ data: lines.map((line) => ({ ...line, invoiceId: invoice.id, createdBy: actor.id })) })
    // The quotation's own last step, taken from it (docs/decisions/document-lifecycles.md rule 2); it stays so even
    // when this invoice is cancelled.
    await tx.quotation.update({
      where: { id: quotationId },
      data: { status: "invoiceCreated", modifiedBy: actor.id, modifiedAt: new Date() },
    })
    return invoice
  })
  return getInvoice(id)
}

export async function createDirectInvoice({ items, expectedGrandTotal, ...data }: CreateDirectInvoiceBody, actor: Actor, requestKey?: string) {
  const settings = await getSettings()
  await assertActiveCustomer(data.customerId)
  if (!(await isDropdownUser("SALES_MANAGER", data.salesManagerId))) {
    throw new BadRequestError(`User ${data.salesManagerId} isn't one of the sales managers (Admin → Dropdowns)`)
  }

  const { id } = await db.$transaction(async (tx) => {
    const made = await documentMadeWith(tx, "Invoice", requestKey)
    if (made) return { id: made }
    const { lines, totals } = await buildLines(tx, items, settingsVat(settings))
    checkExpectedTotal("invoice", expectedGrandTotal, { lines, totals })
    await assertStock(lines, tx)
    // Without a quotation, the invoice starts its own sales order, in its branch (modules/sales/sales-overview).
    const order = await tx.salesOrder.create({
      data: { orderNumber: await nextDocumentNumber(tx, "SO", actor.branchId), branchId: actor.branchId, createdBy: actor.id },
    })
    const invoice = await tx.invoice.create({
      data: {
        ...data,
        salesOrderId: order.id,
        draftNumber: await nextDocumentNumber(tx, "IN", actor.branchId, { draft: true }),
        requestKey,
        ...totals,
        branchId: actor.branchId,
        createdBy: actor.id,
      },
    })
    await tx.invoiceItem.createMany({ data: lines.map((line) => ({ ...line, invoiceId: invoice.id, createdBy: actor.id })) })
    return invoice
  })
  return getInvoice(id)
}

// Drafts and prepared invoices. Sending `items` replaces every line, with the current product cost; a product on the
// invoice's quotation keeps the quotation's VAT rate, any other gets the rate that applies now. A prepared invoice whose
// goods (products and quantities) change is a draft again: the preparer prepared other goods.
export async function updateInvoice(id: number, { items, expectedGrandTotal, ...data }: UpdateInvoiceBody, actor: Actor) {
  const settings = await getSettings()

  await db.$transaction(async (tx) => {
    // Locks the row, so an edit can't cross a finalize or another edit.
    await tx.$executeRaw`SELECT 1 FROM "Invoice" WHERE id = ${id} FOR UPDATE`
    const before = await tx.invoice.findUnique({
      where: { id },
      select: {
        status: true,
        quotationId: true,
        repairId: true,
        warrantyClaimId: true,
        paymentMethod: true,
        paymentDetails: true,
        cancelRequestedAt: true,
      },
    })
    if (!before) throw new NotFoundError("Invoice", String(id))
    if (before.repairId !== null) throw new RepairInvoiceError(id)
    if (before.warrantyClaimId !== null) throw new WarrantyInvoiceError(id)
    if (!editableStatuses.includes(before.status)) throw new InvoiceNotDraftError(id)
    if (before.cancelRequestedAt !== null) throw new InvoiceCancelRequestedError(id)
    assertPayment("sales", data.paymentMethod ?? before.paymentMethod, data.paymentDetails === undefined ? before.paymentDetails : data.paymentDetails)

    const modified = { modifiedBy: actor.id, modifiedAt: new Date() }
    let totals
    if (items) {
      const vat = before.quotationId === null ? settingsVat(settings) : await quotationVat(tx, before.quotationId, settings)
      const built = await buildLines(tx, items, vat, await trackingTypesOnDraft(tx, id))
      checkExpectedTotal("invoice", expectedGrandTotal, built)
      await assertStock(built.lines, tx)
      const oldLines = await tx.invoiceItem.findMany({ where: { invoiceId: id, isDeleted: false }, select: { productId: true, quantity: true } })
      await tx.invoiceItem.updateMany({ where: { invoiceId: id, isDeleted: false }, data: { isDeleted: true, ...modified } })
      await tx.invoiceItem.createMany({ data: built.lines.map((line) => ({ ...line, invoiceId: id, createdBy: actor.id })) })
      await releasePicksBeyondLines(tx, id, built.lines, actor)
      if (!sameGoods(oldLines, built.lines)) await backToDraft(tx, id, actor)
      totals = built.totals
    }
    await tx.invoice.update({ where: { id }, data: { ...data, ...totals, ...modified } })
  })
  return getInvoice(id)
}

/**
 * Gives a prepared invoice (a service one may be a draft) its invoice number and commits its stock (no longer available; it leaves the warehouse when the
 * delivery note is issued). Every serial-tracked line needs its units scanned (409 SERIALS_MISSING); every scanned unit
 * is sold on it. Each line's warranty starts today. It also gets its draft delivery
 * note. A sales invoice must be prepared (409 ITEM_PREPARER_REQUIRED); none can wait for a cancel decision.
 */
export async function finalizeInvoice(id: number, actor: Actor) {
  const settings = await getSettings()
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT 1 FROM "Invoice" WHERE id = ${id} FOR UPDATE`
    const invoice = await tx.invoice.findUnique({
      where: { id },
      select: {
        status: true,
        repairId: true,
        warrantyClaimId: true,
        branchId: true,
        type: true,
        cancelRequestedAt: true,
        items: {
          where: { isDeleted: false },
          select: { id: true, productId: true, quantity: true, warrantyMonths: true, trackingType: true, product: { select: { sku: true } } },
        },
      },
    })
    if (!invoice) throw new NotFoundError("Invoice", String(id))
    if (invoice.repairId !== null) throw new RepairInvoiceError(id)
    if (invoice.warrantyClaimId !== null) throw new WarrantyInvoiceError(id)
    if (!editableStatuses.includes(invoice.status)) throw new InvoiceNotDraftError(id)
    if (invoice.cancelRequestedAt !== null) throw new InvoiceCancelRequestedError(id)
    if (invoice.type === "sales" && invoice.status !== "prepared") throw new ItemPreparerRequiredError(id)

    // In the invoice's branch, so the number matches the document whoever finalizes it.
    const invoiceNumber = await nextDocumentNumber(tx, "IN", invoice.branchId)
    await finalizeStock(tx, id, invoiceNumber, invoice.items, actor)

    const day = today(settings.timezone)
    for (const item of invoice.items) {
      await tx.invoiceItem.update({
        where: { id: item.id },
        data: { warrantyEndsAt: item.warrantyMonths > 0 ? addMonths(day, item.warrantyMonths) : null },
      })
    }

    const now = new Date()
    await tx.invoice.update({
      where: { id },
      data: { status: "finalized", invoiceNumber, finalizedBy: actor.id, finalizedAt: now, modifiedBy: actor.id, modifiedAt: now },
    })
    // The delivery note is made by the finalizer, so it gets their branch (which may not be the invoice's). It's a draft
    // until issued, when it gets its final number (delivery-notes.service.ts).
    await createDeliveryNote(tx, id, actor)
  })
  return getInvoice(id)
}


/** A finalized invoice's draft delivery note, made by the finalizer (so it gets their branch, which may not be the invoice's). */
export async function createDeliveryNote(tx: Prisma.TransactionClient, invoiceId: number, actor: Actor) {
  await tx.deliveryNote.create({
    data: {
      deliveryNoteNumber: await nextDocumentNumber(tx, "DN", actor.branchId, { draft: true }),
      invoiceId,
      branchId: actor.branchId,
      createdBy: actor.id,
    },
  })
}

/**
 * A new draft delivery note for a finalized invoice whose note was cancelled (a mistake on it). The invoice's stock
 * stayed committed, so nothing moves and the invoice's status doesn't change.
 */
export async function makeNewDeliveryNote(id: number, actor: Actor) {
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT 1 FROM "Invoice" WHERE id = ${id} FOR UPDATE`
    const invoice = await tx.invoice.findUnique({
      where: { id },
      select: { status: true, isImported: true, repairId: true, warrantyClaimId: true, cancelRequestedAt: true, deliveryNotes: liveDeliveryNotes },
    })
    if (!invoice) throw new NotFoundError("Invoice", String(id))
    if (invoice.repairId !== null) throw new RepairInvoiceError(id)
    if (invoice.warrantyClaimId !== null) throw new WarrantyInvoiceError(id)
    if (invoice.isImported) throw new InvoiceImportedError(id)
    if (invoice.status !== "finalized") throw new InvoiceNotFinalizedError(id)
    if (invoice.cancelRequestedAt !== null) throw new InvoiceCancelRequestedError(id)
    const live = invoice.deliveryNotes[0]
    if (live) throw new DeliveryNoteExistsError(live.deliveryNoteNumber)
    await createDeliveryNote(tx, id, actor)
  })
  return getInvoice(id)
}

const liveDeliveryNotes = {
  where: { status: { not: "cancelled" } },
  select: { deliveryNoteNumber: true },
} satisfies Prisma.Invoice$deliveryNotesArgs

// Only cancelling a finalized invoice can need approval (Admin → Approvals, INVOICE_CANCELLATIONS): its committed stock
// comes back. Then INVOICES.CANCEL only asks (the reason, who and when are kept on the invoice, nothing else changes,
// and the invoice can't be edited, scanned or given a delivery note meanwhile; the request is a `requested` Approval
// row); INVOICES.APPROVE_CANCEL then cancels it, or REJECT_CANCEL clears the request, and the one who asked may
// withdraw it. Otherwise it is cancelled at once, an automatic approval. A draft or prepared invoice is cancelled at
// once, with no approval: nothing was committed.
const CANCEL_SCREEN = "INVOICE_CANCELLATIONS"

type LockedInvoice = Awaited<ReturnType<typeof lockForCancel>>

/** Locks the invoice and reads what cancelling needs; refuses one that isn't a sale's, is cancelled or was imported. */
async function lockForCancel(tx: Prisma.TransactionClient, id: number) {
  await tx.$executeRaw`SELECT 1 FROM "Invoice" WHERE id = ${id} FOR UPDATE`
  const invoice = await tx.invoice.findUnique({
    where: { id },
    select: {
      status: true,
      invoiceNumber: true,
      isImported: true,
      repairId: true,
      warrantyClaimId: true,
      cancelRequestedBy: true,
      cancelRequestedAt: true,
      cancelReason: true,
      items: { where: { isDeleted: false }, select: { productId: true, quantity: true } },
      deliveryNotes: liveDeliveryNotes,
    },
  })
  if (!invoice) throw new NotFoundError("Invoice", String(id))
  if (invoice.repairId !== null) throw new RepairInvoiceError(id)
  if (invoice.warrantyClaimId !== null) throw new WarrantyInvoiceError(id)
  if (cancelledInvoiceStatuses.includes(invoice.status)) throw new InvoiceCancelledError(id)
  if (invoice.isImported) throw new InvoiceImportedError(id)
  return invoice
}

/** A finalized invoice is cancelled only once its delivery note is (docs/decisions/document-lifecycles.md rule 4). */
function assertDeliveryNoteCancelled(invoice: LockedInvoice) {
  const liveNote = invoice.deliveryNotes[0]
  if (liveNote) throw new DeliveryNoteNotCancelledError(liveNote.deliveryNoteNumber)
}

function assertMayCancelFinalized(granted: readonly PermissionKey[]) {
  if (!granted.includes("INVOICES.CANCEL_FINALIZED")) {
    throw new ForbiddenError("INVOICES.CANCEL_FINALIZED", "You may not cancel a finalized invoice: ask someone who may")
  }
}

/**
 * Cancels it at the stage it is at (cancelled, cancelledAfterPrepared, cancelledAfterFinalized). A draft's or prepared
 * invoice's scanned units are released; a finalized one's committed stock becomes available again and its units go
 * back in stock (its delivery note is cancelled, so the goods never left). The quotation doesn't change.
 */
async function cancelLocked(tx: Prisma.TransactionClient, id: number, invoice: LockedInvoice, reason: string, actor: Actor) {
  await cancelSaleStock(tx, id, invoice, actor)
  const now = new Date()
  await tx.invoice.update({
    where: { id },
    data: {
      status: cancelledStatusOf(invoice.status),
      cancelReason: reason,
      cancelledBy: actor.id,
      cancelledAt: now,
      modifiedBy: actor.id,
      modifiedAt: now,
    },
  })
}

/**
 * Cancels the invoice with the reason. A finalized one, once its delivery note is cancelled: at once, or, when that
 * needs approval, it asks (409 INVOICE_CANCEL_REQUESTED when it is already asked). Cancelling a finalized one at once
 * needs INVOICES.CANCEL_FINALIZED; asking doesn't, its approver needs it.
 */
export async function cancelInvoice(id: number, reason: string, actor: Actor, granted: readonly PermissionKey[]) {
  await db.$transaction(async (tx) => {
    const invoice = await lockForCancel(tx, id)
    if (invoice.cancelRequestedAt !== null) throw new InvoiceCancelRequestedError(id)
    if (invoice.status !== "finalized") return cancelLocked(tx, id, invoice, reason, actor)
    assertDeliveryNoteCancelled(invoice)
    if (await isApprovalRequired(CANCEL_SCREEN, tx)) return requestCancel(tx, id, reason, actor)
    assertMayCancelFinalized(granted)
    await cancelLocked(tx, id, invoice, reason, actor)
    await recordApproval(tx, { screen: CANCEL_SCREEN, documentId: id, decision: "approved", isAutomatic: true }, actor)
  })
  return getInvoice(id)
}

async function requestCancel(tx: Prisma.TransactionClient, id: number, reason: string, actor: Actor) {
  const now = new Date()
  await tx.invoice.update({
    where: { id },
    data: { cancelReason: reason, cancelRequestedBy: actor.id, cancelRequestedAt: now, modifiedBy: actor.id, modifiedAt: now },
  })
  await recordApproval(tx, { screen: CANCEL_SCREEN, documentId: id, decision: "requested", reason }, actor)
}

/** Approves the request: the invoice is cancelled with its reason. A finalized one also needs INVOICES.CANCEL_FINALIZED. */
export async function approveCancel(id: number, actor: Actor, granted: readonly PermissionKey[]) {
  await db.$transaction(async (tx) => {
    const invoice = await lockForCancel(tx, id)
    if (invoice.cancelRequestedAt === null || invoice.cancelReason === null) throw new NoCancelRequestError(id)
    if (invoice.status === "finalized") {
      assertDeliveryNoteCancelled(invoice)
      assertMayCancelFinalized(granted)
    }
    await cancelLocked(tx, id, invoice, invoice.cancelReason, actor)
    await recordApproval(tx, { screen: CANCEL_SCREEN, documentId: id, decision: "approved" }, actor)
  })
  return getInvoice(id)
}

/**
 * Rejects the request (with a reason) or, `withdraw`, takes it back (only the one who asked). The invoice stays as it was;
 * the request's reason stays in its Approval history (the `requested` row).
 */
export async function clearCancelRequest(id: number, actor: Actor, decision: { reject: string } | "withdraw") {
  await db.$transaction(async (tx) => {
    const invoice = await lockForCancel(tx, id)
    if (invoice.cancelRequestedAt === null) throw new NoCancelRequestError(id)
    if (decision === "withdraw" && invoice.cancelRequestedBy !== actor.id) throw new NotCancelRequesterError(id)
    await tx.invoice.update({
      where: { id },
      data: { cancelReason: null, cancelRequestedBy: null, cancelRequestedAt: null, modifiedBy: actor.id, modifiedAt: new Date() },
    })
    await recordApproval(
      tx,
      decision === "withdraw"
        ? { screen: CANCEL_SCREEN, documentId: id, decision: "withdrawn" }
        : { screen: CANCEL_SCREEN, documentId: id, decision: "rejected", reason: decision.reject },
      actor,
    )
  })
  return getInvoice(id)
}

/** The users who can be picked as an invoice's item preparer (Admin → Dropdowns). */
export const listItemPreparers = () => dropdownUsers("ITEM_PREPARER")

/**
 * Sets or changes the item preparer, which makes the invoice prepared. Every serial-tracked unit must be scanned first
 * (409 SERIALS_MISSING).
 */
export async function setItemPreparer(id: number, userId: string, actor: Actor) {
  await db.$transaction(async (tx) => {
    // Inside the transaction, so an admin can't remove the user from the dropdown while this invoice is saved.
    if (!(await isDropdownUser("ITEM_PREPARER", userId, tx))) {
      throw new BadRequestError(`User ${userId} isn't one of the item preparers (Admin → Dropdowns)`)
    }
    await tx.$executeRaw`SELECT 1 FROM "Invoice" WHERE id = ${id} FOR UPDATE`
    const invoice = await tx.invoice.findUnique({
      where: { id },
      select: {
        status: true,
        repairId: true,
        warrantyClaimId: true,
        cancelRequestedAt: true,
        items: { where: { isDeleted: false }, select: { productId: true, quantity: true, trackingType: true, product: { select: { sku: true } } } },
      },
    })
    if (!invoice) throw new NotFoundError("Invoice", String(id))
    if (invoice.repairId !== null) throw new RepairInvoiceError(id)
    if (invoice.warrantyClaimId !== null) throw new WarrantyInvoiceError(id)
    if (!editableStatuses.includes(invoice.status)) throw new InvoiceNotDraftError(id)
    if (invoice.cancelRequestedAt !== null) throw new InvoiceCancelRequestedError(id)
    await assertSerialsScanned(tx, id, invoice.items)
    const now = new Date()
    await tx.invoice.update({ where: { id }, data: { status: "prepared", itemPreparerId: userId, modifiedBy: actor.id, modifiedAt: now } })
  })
  return getInvoice(id)
}

export async function assertActiveCustomer(id: string) {
  const customer = await db.customer.findUnique({ where: { id }, select: { isDeleted: true } })
  if (!customer || customer.isDeleted) throw new BadRequestError(`Customer ${id} doesn't exist or is deleted`)
}
