import { Prisma, type InvoiceStatus } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { BadRequestError, ForbiddenError, NotFoundError } from "#http/errors.js"
import { paginate, searchWords } from "#http/pagination.js"
import type { Actor } from "#security/auth.plugin.js"
import type { PermissionKey } from "#security/permissions.js"
import { dropdownUsers, isDropdownUser } from "#modules/admin/dropdowns/dropdowns.service.js"
import { nextDocumentNumber } from "#modules/system/numbers/numbers.service.js"
import { checkExpectedTotal } from "#money/cents.js"
import { getSettings, today } from "#modules/admin/settings/settings.service.js"
import {
  InvoiceCancelledError,
  InvoiceExistsError,
  InvoiceImportedError,
  InvoiceNotDraftError,
  QuotationNotConfirmedError,
  RepairInvoiceError,
  WarrantyInvoiceError,
} from "./invoices.errors.js"
import { buildLines, quotationVat, settingsVat, trackingTypesOnDraft } from "./invoices.service.lines.js"
import { addMonths, assertPayment } from "./invoices.rules.js"
import { releasePicksBeyondLines } from "./invoices.service.serials.js"
import { assertStock, cancelStock, finalizeStock } from "./invoices.service.stock.js"
import type { CreateDirectInvoiceBody, CreateInvoiceBody, ListInvoicesQuery, UpdateInvoiceBody } from "./invoices.schema.js"

// A sales invoice is made as a draft from a confirmed quotation (or, with INVOICES.CREATE_DIRECT, without one). The
// header is the quotation's; the lines start as the quotation's and are priced like quotation lines
// (#money/lineAmounts.ts), with the current product cost and VAT rate, so the invoice keeps its own prices next to the
// quotation's. A draft can be edited; finalizing numbers it and commits its stock (sold, no longer available, still on
// the shelf until its delivery note is issued); cancelling gives the stock back (finalized only) and gives the quotation
// back the status it had. Nothing can be invoiced beyond the available stock. Finalizing also makes its draft delivery
// note (modules/sales/delivery-notes), whose issuing takes the goods out of the warehouse; cancelling cancels the note.
// Imported old service and warranty invoices are listed and read here too, but never changed (isImported).
//
// Serial-tracked lines need a scanned unit for every unit before finalizing, quantity-tracked ones may have some
// (invoices.service.serials.ts); finalizing sells them and starts each line's warranty. A repair invoice (repairId) is an invoice too, but it moves no stock and its
// job's statuses move with it, so it has its own list and actions (modules/after-sales/repair-invoices): these refuse it (409
// REPAIR_INVOICE) and leave it out. So is a warranty claim's invoice (warrantyClaimId, modules/after-sales/warranty-invoices,
// 409 WARRANTY_INVOICE): it moves stock as these do, through finalizeStock and cancelStock (invoices.service.stock.ts).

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
  deliveryNote: { select: { id: true, deliveryNoteNumber: true, status: true } },
  creator: person,
  finalizer: person,
  canceller: person,
} satisfies Prisma.InvoiceInclude

export function listInvoices({ q, since, status, type, customerId, quotationId, ...page }: ListInvoicesQuery) {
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
      // A draft still needs someone, so it stays in a list however old it is.
      since ? { OR: [{ createdAt: { gte: since } }, { status: "draft" }] } : {},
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
  return invoice
}

/** The users who can be picked as the sales manager of an invoice made without a quotation (Admin → Dropdowns). */
export const listSalesManagers = () => dropdownUsers("SALES_MANAGER")

export async function createInvoice({ quotationId, items, expectedGrandTotal, ...data }: CreateInvoiceBody, actor: Actor) {
  const settings = await getSettings()

  const { id } = await db.$transaction(async (tx) => {
    // Locks the quotation, so two invoices for it can't be made at once (the partial unique index also stops that),
    // and its VAT rates can't change while the invoice's lines are worked out from them.
    await tx.$executeRaw`SELECT 1 FROM "Quotation" WHERE id = ${quotationId} FOR UPDATE`
    const quotation = await tx.quotation.findUnique({ where: { id: quotationId } })
    if (!quotation || quotation.isDeleted) throw new NotFoundError("Quotation", String(quotationId))
    const live = await tx.invoice.findFirst({ where: { quotationId, status: { notIn: cancelledStatuses } }, select: { id: true } })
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
        quotationId,
        quotationStatusBefore: quotation.status,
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
    // Locks the quotation (QuotationInvoicedError) until the invoice is cancelled.
    await tx.quotation.update({
      where: { id: quotationId },
      data: { status: "invoiceCreated", modifiedBy: actor.id, modifiedAt: new Date() },
    })
    return invoice
  })
  return getInvoice(id)
}

export async function createDirectInvoice({ items, expectedGrandTotal, ...data }: CreateDirectInvoiceBody, actor: Actor) {
  const settings = await getSettings()
  await assertActiveCustomer(data.customerId)
  if (!(await isDropdownUser("SALES_MANAGER", data.salesManagerId))) {
    throw new BadRequestError(`User ${data.salesManagerId} isn't one of the sales managers (Admin → Dropdowns)`)
  }

  const { id } = await db.$transaction(async (tx) => {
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

// Drafts only. Sending `items` replaces every line, with the current product cost; a product on the invoice's quotation
// keeps the quotation's VAT rate, any other gets the rate that applies now.
export async function updateInvoice(id: number, { items, expectedGrandTotal, ...data }: UpdateInvoiceBody, actor: Actor) {
  const settings = await getSettings()

  await db.$transaction(async (tx) => {
    // Locks the row, so an edit can't cross a finalize or another edit.
    await tx.$executeRaw`SELECT 1 FROM "Invoice" WHERE id = ${id} FOR UPDATE`
    const before = await tx.invoice.findUnique({
      where: { id },
      select: { status: true, quotationId: true, repairId: true, warrantyClaimId: true, paymentMethod: true, paymentDetails: true },
    })
    if (!before) throw new NotFoundError("Invoice", String(id))
    if (before.repairId !== null) throw new RepairInvoiceError(id)
    if (before.warrantyClaimId !== null) throw new WarrantyInvoiceError(id)
    if (before.status !== "draft") throw new InvoiceNotDraftError(id)
    assertPayment("sales", data.paymentMethod ?? before.paymentMethod, data.paymentDetails === undefined ? before.paymentDetails : data.paymentDetails)

    const modified = { modifiedBy: actor.id, modifiedAt: new Date() }
    let totals
    if (items) {
      const vat = before.quotationId === null ? settingsVat(settings) : await quotationVat(tx, before.quotationId, settings)
      const built = await buildLines(tx, items, vat, await trackingTypesOnDraft(tx, id))
      checkExpectedTotal("invoice", expectedGrandTotal, built)
      await assertStock(built.lines, tx)
      await tx.invoiceItem.updateMany({ where: { invoiceId: id, isDeleted: false }, data: { isDeleted: true, ...modified } })
      await tx.invoiceItem.createMany({ data: built.lines.map((line) => ({ ...line, invoiceId: id, createdBy: actor.id })) })
      await releasePicksBeyondLines(tx, id, built.lines, actor)
      totals = built.totals
    }
    await tx.invoice.update({ where: { id }, data: { ...data, ...totals, ...modified } })
  })
  return getInvoice(id)
}

/**
 * Gives a draft its invoice number and commits its stock (no longer available; it leaves the warehouse when the
 * delivery note is issued). Every serial-tracked line needs its units scanned (409 SERIALS_MISSING); every scanned unit
 * is sold on it. Each line's warranty starts today. It also gets its draft delivery
 * note.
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
        items: {
          where: { isDeleted: false },
          select: { id: true, productId: true, quantity: true, warrantyMonths: true, trackingType: true, product: { select: { sku: true } } },
        },
      },
    })
    if (!invoice) throw new NotFoundError("Invoice", String(id))
    if (invoice.repairId !== null) throw new RepairInvoiceError(id)
    if (invoice.warrantyClaimId !== null) throw new WarrantyInvoiceError(id)
    if (invoice.status !== "draft") throw new InvoiceNotDraftError(id)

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

// A draft that's cancelled becomes cancelled, a finalized one cancelledAfterFinalized.
const cancelledStatuses: InvoiceStatus[] = ["cancelled", "cancelledAfterFinalized"]

/**
 * Cancels a draft (→ cancelled; its scanned units are released) or a finalized invoice (→ cancelledAfterFinalized), and
 * its delivery note. A finalized invoice's stock becomes available again: released when its delivery note wasn't
 * issued (the goods never left; what is on a stock transfer becomes available when the transfer gives it back), returned into the warehouse it was issued from when it was. Its units go back in stock. The quotation gets back the status it had before it was invoiced, so it can be invoiced
 * again.
 */
export async function cancelInvoice(id: number, actor: Actor, granted: readonly PermissionKey[]) {
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT 1 FROM "Invoice" WHERE id = ${id} FOR UPDATE`
    const invoice = await tx.invoice.findUnique({
      where: { id },
      select: {
        status: true,
        invoiceNumber: true,
        isImported: true,
        repairId: true,
        warrantyClaimId: true,
        quotationId: true,
        quotationStatusBefore: true,
        items: { where: { isDeleted: false }, select: { productId: true, quantity: true } },
        deliveryNote: { select: { status: true, warehouseId: true } },
      },
    })
    if (!invoice) throw new NotFoundError("Invoice", String(id))
    if (invoice.repairId !== null) throw new RepairInvoiceError(id)
    if (invoice.warrantyClaimId !== null) throw new WarrantyInvoiceError(id)
    if (cancelledStatuses.includes(invoice.status)) throw new InvoiceCancelledError(id)
    if (invoice.isImported) throw new InvoiceImportedError(id)
    if (invoice.status === "finalized" && !granted.includes("INVOICES.CANCEL_FINALIZED")) {
      throw new ForbiddenError(
        "INVOICES.CANCEL_FINALIZED",
        "You may not cancel a finalized invoice (its goods may have left): ask someone who may",
      )
    }

    await cancelStock(tx, id, invoice, actor)
    const now = new Date()
    if (invoice.quotationId !== null && invoice.quotationStatusBefore) {
      await tx.quotation.updateMany({
        where: { id: invoice.quotationId, status: "invoiceCreated" },
        data: { status: invoice.quotationStatusBefore, modifiedBy: actor.id, modifiedAt: now },
      })
    }
    await tx.invoice.update({
      where: { id },
      data: {
        status: invoice.status === "finalized" ? "cancelledAfterFinalized" : "cancelled",
        cancelledBy: actor.id,
        cancelledAt: now,
        modifiedBy: actor.id,
        modifiedAt: now,
      },
    })
  })
  return getInvoice(id)
}


export async function assertActiveCustomer(id: string) {
  const customer = await db.customer.findUnique({ where: { id }, select: { isDeleted: true } })
  if (!customer || customer.isDeleted) throw new BadRequestError(`Customer ${id} doesn't exist or is deleted`)
}
