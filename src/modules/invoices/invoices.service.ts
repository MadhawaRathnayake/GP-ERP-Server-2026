import { Prisma, type InvoicePaymentMethod, type InvoiceStatus, type SalesDocumentType } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { BadRequestError, NotFoundError } from "#http/errors.js"
import { paginate } from "#http/pagination.js"
import type { Actor } from "#security/auth.plugin.js"
import { dropdownUsers, isDropdownUser } from "#modules/dropdowns/dropdowns.service.js"
import { nextDocumentNumber } from "#modules/numbers/numbers.service.js"
import { lineAmounts, quotationTotals, roundMoney, serviceTotals } from "#modules/quotations/quotations.amounts.js"
import { assertReferencesFit, referenceNumbers } from "#modules/quotations/quotations.references.js"
import type { QuotationItemInput } from "#modules/quotations/quotations.schema.js"
import { getSettings, today } from "#modules/settings/settings.service.js"
import { commit, release, returnIssued } from "#modules/stock/stock.service.js"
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
import { addMonths, contentProblems, paymentProblems, quantitiesByProduct, stockShortages, type StockNeed } from "./invoices.rules.js"
import { invoiceStockOnTransfers } from "#modules/stock-transfers/stock-transfers.service.js"
import { releaseAllPicks, releasePicksBeyondLines, returnSoldUnits, sellPickedUnits } from "./invoices.serials.js"
import type { CreateDirectInvoiceBody, CreateInvoiceBody, ListInvoicesQuery, UpdateInvoiceBody } from "./invoices.schema.js"

// An invoice is made as a draft from a confirmed quotation (or, with INVOICES.CREATE_DIRECT, without one). The header
// is the quotation's; the lines start as the quotation's and are priced like quotation lines (quotations.amounts.ts),
// with the current product cost and VAT rate, so the invoice keeps its own prices next to the quotation's. A draft can
// be edited; finalizing numbers it and commits its stock (sold, no longer available, still on the shelf until its
// delivery note is issued); cancelling gives the stock back (finalized only) and gives the quotation back the status it
// had. Nothing can be invoiced beyond the available stock. Finalizing a sales or warranty invoice also makes its draft
// delivery note (modules/delivery-notes), whose issuing takes the goods out of the warehouse; cancelling cancels the note.
//
// Serial-tracked lines need a scanned unit for every unit before finalizing (invoices.serials.ts); finalizing sells
// them and starts each line's warranty. A repair invoice (repairId) is an invoice too, but it moves no stock and its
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
      serviceCharge: true,
      grandTotal: true,
      createdAt: true,
      items: {
        where: { isDeleted: false },
        orderBy: { lineNo: "asc" },
        select: { productId: true, quantity: true, unitPrice: true, unitCost: true, discountAmount: true, lineTotal: true },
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

export async function createInvoice({ quotationId, items, ...data }: CreateInvoiceBody, actor: Actor) {
  const settings = await getSettings()
  const lines = await buildLines(items, settings.vatRate)
  await assertStock(lines)

  const { id } = await db.$transaction(async (tx) => {
    // Locks the quotation, so two invoices for it can't be made at once (the partial unique index also stops that).
    await tx.$executeRaw`SELECT 1 FROM "Quotation" WHERE id = ${quotationId} FOR UPDATE`
    const quotation = await tx.quotation.findUnique({ where: { id: quotationId } })
    if (!quotation || quotation.isDeleted) throw new NotFoundError("Quotation", String(quotationId))
    const live = await tx.invoice.findFirst({ where: { quotationId, status: { notIn: cancelledStatuses } }, select: { id: true } })
    if (live || quotation.status === "invoiceCreated") throw new InvoiceExistsError(quotationId)
    if (quotation.status !== "paymentConfirmed" && quotation.status !== "creditConfirmed") {
      throw new QuotationNotConfirmedError(quotationId)
    }
    assertRules(quotation.type, lines.length, data.serviceCharge, data.paymentMethod, data.paymentDetails)
    // Checked again: the invoice the quotation refers to may have been cancelled since.
    await assertReferencesFit({ oldInvoiceId: quotation.oldInvoiceId, oldSerialItemId: quotation.oldSerialItemId }, tx)

    const invoice = await tx.invoice.create({
      data: {
        ...data,
        draftNumber: await nextDocumentNumber(tx, "IN", actor.branchId, { draft: true }),
        quotationId,
        quotationStatusBefore: quotation.status,
        salesOrderId: quotation.salesOrderId,
        customerId: quotation.customerId,
        salesManagerId: quotation.salesManagerId,
        type: quotation.type,
        repairReceiveNoteId: quotation.repairReceiveNoteId,
        troubleshootId: quotation.troubleshootId,
        oldInvoiceId: quotation.oldInvoiceId,
        oldInvoiceNumber: quotation.oldInvoiceNumber,
        oldSerialItemId: quotation.oldSerialItemId,
        oldSerialNumber: quotation.oldSerialNumber,
        productModel: quotation.productModel,
        paymentTerms: quotation.paymentTerms,
        deliveryLocation: quotation.deliveryLocation,
        ...pricing(quotation.type, data.serviceCharge, lines, settings.vatRate),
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

export async function createDirectInvoice({ items, ...data }: CreateDirectInvoiceBody, actor: Actor) {
  const settings = await getSettings()
  await assertActiveCustomer(data.customerId)
  if (!(await isDropdownUser("SALES_MANAGER", data.salesManagerId))) {
    throw new BadRequestError(`User ${data.salesManagerId} isn't one of the sales managers (Admin → Dropdowns)`)
  }
  const lines = await buildLines(items, settings.vatRate)
  await assertStock(lines)

  const { id } = await db.$transaction(async (tx) => {
    await assertReferencesFit({ oldInvoiceId: data.oldInvoiceId, oldSerialItemId: data.oldSerialItemId }, tx)
    // Without a quotation, the invoice starts its own sales order, in its branch (modules/sales-orders).
    const order = await tx.salesOrder.create({
      data: { orderNumber: await nextDocumentNumber(tx, "SO", actor.branchId), branchId: actor.branchId, createdBy: actor.id },
    })
    const invoice = await tx.invoice.create({
      data: {
        ...data,
        salesOrderId: order.id,
        ...(await referenceNumbers(data, tx)),
        draftNumber: await nextDocumentNumber(tx, "IN", actor.branchId, { draft: true }),
        ...pricing(data.type, data.serviceCharge, lines, settings.vatRate),
        branchId: actor.branchId,
        createdBy: actor.id,
      },
    })
    await tx.invoiceItem.createMany({ data: lines.map((line) => ({ ...line, invoiceId: invoice.id, createdBy: actor.id })) })
    return invoice
  })
  return getInvoice(id)
}

// Drafts only. Sending `items` replaces every line, with the current product cost and VAT rate; a service invoice's
// totals are worked out again whenever its charge is sent.
export async function updateInvoice(id: number, { items, ...data }: UpdateInvoiceBody, actor: Actor) {
  const { vatRate } = await getSettings()
  const lines = items && (await buildLines(items, vatRate))
  if (lines) await assertStock(lines)

  await db.$transaction(async (tx) => {
    // Locks the row, so an edit can't cross a finalize or another edit.
    await tx.$executeRaw`SELECT 1 FROM "Invoice" WHERE id = ${id} FOR UPDATE`
    const before = await tx.invoice.findUnique({
      where: { id },
      select: { status: true, type: true, repairId: true, warrantyClaimId: true, serviceCharge: true, paymentMethod: true, paymentDetails: true },
    })
    if (!before) throw new NotFoundError("Invoice", String(id))
    if (before.repairId !== null) throw new RepairInvoiceError(id)
    if (before.warrantyClaimId !== null) throw new WarrantyInvoiceError(id)
    if (before.status !== "draft") throw new InvoiceNotDraftError(id)
    const serviceCharge = data.serviceCharge === undefined ? before.serviceCharge : data.serviceCharge
    assertRules(
      before.type,
      lines ? lines.length : await tx.invoiceItem.count({ where: { invoiceId: id, isDeleted: false } }),
      serviceCharge,
      data.paymentMethod === undefined ? before.paymentMethod : data.paymentMethod,
      data.paymentDetails === undefined ? before.paymentDetails : data.paymentDetails,
    )

    const modified = { modifiedBy: actor.id, modifiedAt: new Date() }
    if (lines) {
      await tx.invoiceItem.updateMany({ where: { invoiceId: id, isDeleted: false }, data: { isDeleted: true, ...modified } })
      await tx.invoiceItem.createMany({ data: lines.map((line) => ({ ...line, invoiceId: id, createdBy: actor.id })) })
      await releasePicksBeyondLines(tx, id, lines, actor)
    }
    const repriced = lines !== undefined || data.serviceCharge !== undefined
    await tx.invoice.update({
      where: { id },
      data: { ...data, ...(repriced && pricing(before.type, serviceCharge, lines ?? [], vatRate)), ...modified },
    })
  })
  return getInvoice(id)
}

/**
 * Gives a draft its invoice number and commits its stock (no longer available; it leaves the warehouse when the
 * delivery note is issued). Every serial-tracked line needs its units
 * scanned (409 SERIALS_MISSING); they are sold on it. Each line's warranty starts today. A sales or warranty invoice also
 * gets its draft delivery note (a service invoice has nothing to deliver).
 */
export async function finalizeInvoice(id: number, actor: Actor) {
  const settings = await getSettings()
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT 1 FROM "Invoice" WHERE id = ${id} FOR UPDATE`
    const invoice = await tx.invoice.findUnique({
      where: { id },
      select: {
        status: true,
        type: true,
        repairId: true,
        warrantyClaimId: true,
        branchId: true,
        items: {
          where: { isDeleted: false },
          select: { id: true, productId: true, quantity: true, warrantyMonths: true, product: { select: { sku: true, trackingType: true } } },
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
    if (invoice.type !== "service") await createDeliveryNote(tx, id, actor)
  })
  return getInvoice(id)
}

/**
 * Finalizing's stock, in the caller's transaction after it has locked the invoice: every serial-tracked line's units
 * scanned and sold on it, then its stock committed (409 when not enough is available). Also used by warranty invoices.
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
export async function cancelInvoice(id: number, actor: Actor) {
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

/** Each line with the product's title, price and cost filled in, the VAT rate, and its amounts (as on quotations). */
async function buildLines(items: QuotationItemInput[], vatRate: number) {
  const productIds = [...new Set(items.map((item) => item.productId))]
  const products = await db.product.findMany({
    where: { id: { in: productIds } },
    select: { id: true, sku: true, title: true, price: true, cost: true, warrantyMonths: true, trackingType: true, isDeleted: true },
  })
  const byId = new Map(products.map((product) => [product.id, product]))
  const taxRate = new Prisma.Decimal(vatRate)
  // A serial-tracked product is on one line, so each scanned unit belongs to exactly one line.
  const serialProducts = items.map((item) => byId.get(item.productId)).filter((product) => product?.trackingType === "serial")
  const twice = serialProducts.find((product, index) => serialProducts.indexOf(product) !== index)
  if (twice) throw new BadRequestError(`${twice.sku} is tracked by serial number: put all of it on one line`)

  return items.map((item, index) => {
    const lineNo = index + 1
    const product = byId.get(item.productId)
    if (!product || product.isDeleted) throw new BadRequestError(`Line ${lineNo}: product ${item.productId} doesn't exist or is deleted`)
    const linePricing = {
      quantity: item.quantity,
      unitPrice: roundMoney(item.unitPrice ?? product.price),
      discountType: item.discountType,
      discountValue: roundMoney(item.discountValue),
      taxRate,
    }
    const amounts = lineAmounts(linePricing)
    if (amounts.discountAmount.gt(amounts.subtotal)) throw new BadRequestError(`Line ${lineNo}: the discount is more than the line subtotal`)
    return {
      lineNo,
      productId: product.id,
      description: item.description ?? product.title,
      unitCost: product.cost,
      warrantyMonths: product.warrantyMonths,
      ...linePricing,
      ...amounts,
    }
  })
}

/** The totals, and the service VAT rate: from the service charge on a service invoice, from the lines otherwise. */
function pricing(type: SalesDocumentType, serviceCharge: Prisma.Decimal | null, lines: Parameters<typeof quotationTotals>[0], vatRate: number) {
  if (type === "service" && serviceCharge) {
    const taxRate = new Prisma.Decimal(vatRate)
    return { ...serviceTotals(serviceCharge, taxRate), serviceTaxRate: taxRate }
  }
  return { ...quotationTotals(lines), serviceTaxRate: null }
}

function assertRules(
  type: SalesDocumentType,
  lineCount: number,
  serviceCharge: Prisma.Decimal | null,
  method: InvoicePaymentMethod | null,
  details: string | null,
) {
  const problems = {
    ...contentProblems(type, { lineCount, hasServiceCharge: serviceCharge !== null }),
    ...paymentProblems(type, method, details),
  }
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
