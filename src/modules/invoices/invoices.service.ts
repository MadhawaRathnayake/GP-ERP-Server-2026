import { Prisma, type InvoicePaymentMethod, type InvoiceStatus, type TrackingType, type VatMethod } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { BadRequestError, ForbiddenError, NotFoundError } from "#http/errors.js"
import { paginate } from "#http/pagination.js"
import type { Actor } from "#security/auth.plugin.js"
import type { PermissionKey } from "#security/permissions.js"
import { dropdownUsers, isDropdownUser } from "#modules/dropdowns/dropdowns.service.js"
import { nextDocumentNumber } from "#modules/numbers/numbers.service.js"
import { calculateAmounts, checkExpectedTotal, fromHundredths, toHundredths } from "#money/cents.js"
import { CALCULATION_VERSION, lineVatRate } from "#money/documentAmounts.js"
import { roundMoney } from "#modules/quotations/quotations.amounts.js"
import type { QuotationItemInput } from "#modules/quotations/quotations.schema.js"
import { getSettings, today, type Settings } from "#modules/settings/settings.service.js"
import { commit, release, returnIssued } from "#modules/stock/stock.service.js"
import { assertStockWithoutSerialCovers } from "#modules/serial-items/serial-items.units.js"
import { searchWords } from "#modules/quotations/quotations.schema.js"
import {
  InsufficientStockError,
  InvoiceCancelledError,
  InvoiceExistsError,
  InvoiceImportedError,
  InvoiceNotDraftError,
  QuotationNotConfirmedError,
  RepairInvoiceError,
  WarrantyInvoiceError,
} from "./invoices.errors.js"
import { addMonths, paymentProblems, quantitiesByProduct, stockShortages, type StockNeed } from "./invoices.rules.js"
import { invoiceStockOnTransfers } from "#modules/stock-transfers/stock-transfers.service.js"
import { releaseAllPicks, releasePicksBeyondLines, returnSoldUnits, sellPickedUnits } from "./invoices.serials.js"
import type { CreateDirectInvoiceBody, CreateInvoiceBody, ListInvoicesQuery, UpdateInvoiceBody } from "./invoices.schema.js"

// A sales invoice is made as a draft from a confirmed quotation (or, with INVOICES.CREATE_DIRECT, without one). The
// header is the quotation's; the lines start as the quotation's and are priced like quotation lines
// (quotations.amounts.ts), with the current product cost and VAT rate, so the invoice keeps its own prices next to the
// quotation's. A draft can be edited; finalizing numbers it and commits its stock (sold, no longer available, still on
// the shelf until its delivery note is issued); cancelling gives the stock back (finalized only) and gives the quotation
// back the status it had. Nothing can be invoiced beyond the available stock. Finalizing also makes its draft delivery
// note (modules/delivery-notes), whose issuing takes the goods out of the warehouse; cancelling cancels the note.
// Imported old service and warranty invoices are listed and read here too, but never changed (isImported).
//
// Serial-tracked lines need a scanned unit for every unit before finalizing, quantity-tracked ones may have some
// (invoices.serials.ts); finalizing sells them and starts each line's warranty. A repair invoice (repairId) is an invoice too, but it moves no stock and its
// job's statuses move with it, so it has its own list and actions (modules/repair-invoices): these refuse it (409
// REPAIR_INVOICE) and leave it out. So is a warranty claim's invoice (warrantyClaimId, modules/warranty-invoices,
// 409 WARRANTY_INVOICE): it moves stock as these do, through finalizeStock and cancelStock below.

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
    // Without a quotation, the invoice starts its own sales order, in its branch (modules/sales-orders).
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
    assertPayment(data.paymentMethod ?? before.paymentMethod, data.paymentDetails === undefined ? before.paymentDetails : data.paymentDetails)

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

/**
 * Finalizing's stock, in the caller's transaction after it has locked the invoice: the serial-tracked lines must have all
 * their units scanned, and every scanned unit is sold on it; then its stock is committed (409 when not enough is
 * available), and what went without a unit must have come out of the stock without a serial number (409 SERIALS_NEEDED).
 * Also used by warranty invoices.
 */
export async function finalizeStock(
  tx: Prisma.TransactionClient,
  invoiceId: number,
  invoiceNumber: string,
  items: Parameters<typeof sellPickedUnits>[3],
  actor: Actor,
) {
  const needs = quantitiesByProduct(items)
  await lockProducts(tx, needs)
  await assertStock(needs, tx)
  await sellPickedUnits(tx, invoiceId, invoiceNumber, items, actor)
  await commit(tx, needs, { invoiceId, reference: invoiceNumber, remarks: "Invoice finalized" }, actor)
  for (const { productId, quantity } of needs) {
    const scanned = await tx.serialItem.count({ where: { invoiceId, productId, status: "sold" } })
    await assertStockWithoutSerialCovers(tx, productId, quantity - scanned)
  }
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

/**
 * Cancelling's stock, in the caller's transaction after it has locked the invoice, and its delivery note cancelled. A
 * finalized invoice's stock becomes available again: released when its delivery note wasn't issued (the goods never
 * left; what is on a stock transfer becomes available when the transfer gives it back), returned into the warehouse it
 * was issued from when it was; its units go back in stock. Any other's scanned units are released. Also used by
 * warranty invoices.
 */
export async function cancelStock(
  tx: Prisma.TransactionClient,
  invoiceId: number,
  invoice: {
    status: InvoiceStatus
    invoiceNumber: string | null
    items: readonly StockNeed[]
    deliveryNote: { status: string; warehouseId: number | null } | null
  },
  actor: Actor,
) {
  if (invoice.status === "finalized") {
    const needs = quantitiesByProduct(invoice.items)
    const source = { invoiceId, reference: invoice.invoiceNumber, remarks: "Invoice cancelled" }
    // DeliveryNote_issued_warehouse_check: an issued note always has its warehouse.
    const issuedFrom = invoice.deliveryNote?.status === "issued" ? invoice.deliveryNote.warehouseId! : null
    await lockProducts(tx, needs)
    if (issuedFrom === null) await release(tx, await stillCommitted(tx, invoiceId, needs), source, actor)
    else await returnIssued(tx, issuedFrom, needs, source, actor)
    await returnSoldUnits(tx, invoiceId, invoice.invoiceNumber, issuedFrom, actor)
  } else {
    await releaseAllPicks(tx, invoiceId, actor)
  }
  const now = new Date()
  await tx.deliveryNote.updateMany({
    where: { invoiceId, status: { not: "cancelled" } },
    data: { status: "cancelled", modifiedBy: actor.id, modifiedAt: now },
  })
}

/**
 * How an invoice's lines get their VAT rates (docs/plans/document-amounts.md D8): an invoice made from a quotation
 * follows the quotation's method, and a product on the quotation keeps the quotation's rate, so the customer pays what
 * was quoted; a direct invoice uses the company's setting now.
 */
interface InvoiceVat {
  method: VatMethod
  companyRate: number
  quotedRates: Map<string, Prisma.Decimal>
}

const settingsVat = (settings: Settings): InvoiceVat => ({
  method: settings.vatMethod,
  companyRate: settings.vatRate,
  quotedRates: new Map(),
})

async function quotationVat(tx: Prisma.TransactionClient, quotationId: number, settings: Settings): Promise<InvoiceVat> {
  const quotation = await tx.quotation.findUniqueOrThrow({
    where: { id: quotationId },
    select: { vatMethod: true, items: { where: { isDeleted: false }, select: { productId: true, taxRate: true } } },
  })
  return {
    method: quotation.vatMethod,
    companyRate: settings.vatRate,
    quotedRates: new Map(quotation.items.map((item) => [item.productId, item.taxRate])),
  }
}

/**
 * The tracking type of each product on a draft's lines: an edited draft keeps it for the products it already had, even
 * if the product's has changed since (docs/plans/serial-numbers.md §C).
 */
export async function trackingTypesOnDraft(tx: Prisma.TransactionClient, invoiceId: number) {
  const lines = await tx.invoiceItem.findMany({ where: { invoiceId, isDeleted: false }, select: { productId: true, trackingType: true } })
  return new Map(lines.map((line) => [line.productId, line.trackingType]))
}

/**
 * Each line ready to save (the product's title, cost, warranty, tracking type and the line's VAT rate filled in, and its
 * amounts), and the invoice's totals and how they were worked out. The amounts come from documentAmounts, in whole
 * cents. A product already on the draft keeps the tracking type it has there (`trackingTypesBefore`).
 */
async function buildLines(
  tx: Prisma.TransactionClient,
  items: QuotationItemInput[],
  vat: InvoiceVat,
  trackingTypesBefore: ReadonlyMap<string, TrackingType> = new Map(),
) {
  const productIds = [...new Set(items.map((item) => item.productId))]
  const products = await tx.product.findMany({
    where: { id: { in: productIds } },
    select: { id: true, sku: true, title: true, price: true, cost: true, vatRate: true, warrantyMonths: true, trackingType: true, isDeleted: true },
  })
  const byId = new Map(products.map((product) => [product.id, product]))
  const trackingTypeOf = (productId: string) => trackingTypesBefore.get(productId) ?? byId.get(productId)?.trackingType
  // A serial-tracked product is on one line, so the units it needs before finalizing are that line's quantity.
  const serialProducts = items.map((item) => item.productId).filter((productId) => trackingTypeOf(productId) === "serial")
  const twice = serialProducts.find((productId, index) => serialProducts.indexOf(productId) !== index)
  if (twice) throw new BadRequestError(`${byId.get(twice)?.sku ?? twice} is tracked by serial number: put all of it on one line`)

  const companyRate = toHundredths(new Prisma.Decimal(vat.companyRate))
  const inputs = items.map((item, index) => {
    const product = byId.get(item.productId)
    if (!product || product.isDeleted) throw new BadRequestError(`Line ${index + 1}: product ${item.productId} doesn't exist or is deleted`)
    const quotedRate = vat.quotedRates.get(product.id)
    const productRate = product.vatRate === null ? null : toHundredths(product.vatRate)
    return {
      item,
      product,
      // What documentAmounts calculates with, in hundredths (cents, or hundredths of a %).
      quantity: BigInt(item.quantity),
      unitPrice: toHundredths(roundMoney(item.unitPrice ?? product.price)),
      discountType: item.discountType,
      discountValue: toHundredths(roundMoney(item.discountValue)),
      vatRate: quotedRate === undefined ? lineVatRate(vat.method, companyRate, productRate) : toHundredths(quotedRate),
    }
  })
  const amounts = calculateAmounts(inputs)

  const lines = amounts.lines.map((line, index) => ({
    lineNo: index + 1,
    productId: line.product.id,
    description: line.item.description ?? line.product.title,
    quantity: line.item.quantity,
    unitPrice: fromHundredths(line.unitPrice),
    unitCost: line.product.cost,
    warrantyMonths: line.product.warrantyMonths,
    trackingType: trackingTypeOf(line.product.id)!,
    discountType: line.discountType,
    discountValue: fromHundredths(line.discountValue),
    taxRate: fromHundredths(line.vatRate),
    subtotal: fromHundredths(line.subtotal),
    discountAmount: fromHundredths(line.discount),
    taxAmount: fromHundredths(line.vat),
    lineTotal: fromHundredths(line.total),
  }))
  const totals = {
    subtotal: fromHundredths(amounts.subtotal),
    discountTotal: fromHundredths(amounts.discount),
    taxTotal: fromHundredths(amounts.vat),
    grandTotal: fromHundredths(amounts.grandTotal),
    vatMethod: vat.method,
    calculationVersion: CALCULATION_VERSION,
  }
  return { lines, totals }
}

function assertPayment(method: InvoicePaymentMethod | null, details: string | null) {
  const problems = paymentProblems("sales", method, details)
  if (Object.keys(problems).length > 0) throw new BadRequestError(Object.values(problems).join(". "), { fields: problems })
}

/**
 * Refuses (409) when the lines need more of a product than is available. Before saving a draft it's an early warning;
 * finalizing checks again inside its transaction (`tx`), with the products locked, and that check is the one that counts.
 */
async function assertStock(lines: readonly StockNeed[], tx?: Prisma.TransactionClient) {
  const needs = quantitiesByProduct(lines)
  if (needs.length === 0) return
  const args = {
    where: { id: { in: needs.map((need) => need.productId) } },
    select: { id: true, sku: true, stockAvailable: true },
  } satisfies Prisma.ProductFindManyArgs
  const levels = tx ? await tx.product.findMany(args) : await db.product.findMany(args)
  const shortages = stockShortages(needs, levels)
  if (shortages.length > 0) throw new InsufficientStockError(shortages)
}

/** Locks the products' rows in id order (quantitiesByProduct sorts them), so two invoices can't deadlock. */
/**
 * What of a finalized invoice's stock is still committed to it: its quantities less what is on stock transfers (moved
 * there from the commitment; those goods become available when the transfer is received or given back).
 */
async function stillCommitted(tx: Prisma.TransactionClient, invoiceId: number, needs: readonly StockNeed[]) {
  const onTransfers = await invoiceStockOnTransfers(tx, invoiceId)
  return needs.map(({ productId, quantity }) => ({
    productId,
    quantity: quantity - onTransfers.filter((line) => line.productId === productId).reduce((total, line) => total + line.quantity, 0),
  }))
}

async function lockProducts(tx: Prisma.TransactionClient, needs: readonly StockNeed[]) {
  if (needs.length === 0) return
  const ids = needs.map((need) => need.productId)
  await tx.$queryRaw`SELECT id FROM "Product" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`
}

export async function assertActiveCustomer(id: string) {
  const customer = await db.customer.findUnique({ where: { id }, select: { isDeleted: true } })
  if (!customer || customer.isDeleted) throw new BadRequestError(`Customer ${id} doesn't exist or is deleted`)
}
