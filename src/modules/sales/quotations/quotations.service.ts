import { Prisma, type QuotationStatus } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { BadRequestError, ForbiddenError, NotFoundError } from "#http/errors.js"
import { paginate, searchWords } from "#http/pagination.js"
import type { Actor } from "#security/auth.plugin.js"
import type { PermissionKey } from "#security/permissions.js"
import { dropdownUsers, isDropdownUser } from "#modules/admin/dropdowns/dropdowns.service.js"
import { nextDocumentNumber } from "#modules/system/numbers/numbers.service.js"
import { getSettings, today, type Settings } from "#modules/admin/settings/settings.service.js"
import { calculateAmounts, checkExpectedTotal, fromHundredths, toHundredths } from "#money/cents.js"
import { CALCULATION_VERSION, lineVatRate } from "#money/documentAmounts.js"
import { roundMoney } from "#money/lineAmounts.js"
import { cancelledInvoiceStatuses } from "#modules/sales/invoices/invoices.rules.js"
import { QuotationInvoiceNotCancelledError, QuotationInvoicedError, QuotationNotActiveError } from "./quotations.errors.js"
import { cancelledStatuses, permissionsForChange } from "./quotations.rules.permissions.js"
import { type CreateQuotationBody, type ListQuotationsQuery, type QuotationItemInput, type UpdateQuotationBody } from "./quotations.schema.js"
import { documentMadeWith } from "#http/requestKey.js"

// A quotation and its lines are saved together. The server works out every amount from the lines
// (platform/money/documentAmounts.ts, rules in docs/decisions/document-amounts.md) and copies the product's price, cost
// and the line's VAT rate onto each line, so a saved quotation never changes when they do.
// Saving new lines soft-deletes the old ones. Only an active quotation can be edited or deleted; its status can change
// until it's invoiceCreated, after which it can only be cancelled, once its invoice is (cancelledAfterFinalized).

const summaryInclude = {
  customer: { select: { id: true, code: true, name: true } },
  salesManager: { select: { id: true, name: true } },
  confirmedBy: { select: { id: true, name: true } },
} satisfies Prisma.QuotationInclude

// The detail also carries what the printed quotation shows about the customer and each product, so printing it needs
// only QUOTATIONS.VIEW.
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
      contactPerson: true,
      contactPhones: true,
      vatNumber: true,
    },
  },
  items: {
    where: { isDeleted: false },
    orderBy: { lineNo: "asc" },
    include: { product: { select: { sku: true, description: true, imageUrl: true } } },
  },
} satisfies Prisma.QuotationInclude

export type QuotationDetail = Prisma.QuotationGetPayload<{ include: typeof detailInclude }>

// Quotations that still need someone: not yet invoiced or cancelled. `since` keeps them in a list however old they are.
const openQuotationStatuses: QuotationStatus[] = ["active", "expired", "creditConfirmed", "paymentConfirmed"]
// Expired is only a mark: the quotation is edited and continued as if it were active.
const editableStatuses: QuotationStatus[] = ["active", "expired"]

export function listQuotations({ q, since, customerId, salesManagerId, status, from, to, includeDeleted, ...page }: ListQuotationsQuery) {
  const where: Prisma.QuotationWhereInput = {
    AND: [
      // Every word must match one of these.
      ...searchWords(q).map((word) => {
        const contains = { contains: word, mode: "insensitive" as const }
        return { OR: [{ quotationNumber: contains }, { customer: { code: contains } }, { customer: { name: contains } }] }
      }),
      since ? { OR: [{ createdAt: { gte: since } }, { status: { in: openQuotationStatuses } }] } : {},
    ],
    ...(customerId && { customerId }),
    ...(salesManagerId && { salesManagerId }),
    ...(status && { status }),
    ...((from || to) && { quotationDate: { ...(from && { gte: from }), ...(to && { lte: to }) } }),
    ...(!includeDeleted && { isDeleted: false }),
  }
  return paginate(
    page,
    (args) => db.quotation.findMany({ where, include: summaryInclude, orderBy: { id: "desc" }, ...args }),
    () => db.quotation.count({ where }),
  )
}

/**
 * List rows of just these quotations, e.g. the ones a live `quotation` event named. Deleted ones too (`isDeleted`), so a
 * client keeping the list can take them out.
 */
export function listQuotationsByIds(ids: number[]) {
  return db.quotation.findMany({ where: { id: { in: ids } }, include: summaryInclude, orderBy: { id: "desc" } })
}

export async function getQuotation(id: number): Promise<QuotationDetail> {
  const quotation = await db.quotation.findUnique({ where: { id }, include: detailInclude })
  if (!quotation) throw new NotFoundError("Quotation", String(id))
  return quotation
}

/** The users who can be picked as a quotation's sales manager (Admin → Dropdowns). */
export const listSalesManagers = () => dropdownUsers("SALES_MANAGER")

export async function createQuotation({ items, expectedGrandTotal, ...data }: CreateQuotationBody, actor: Actor, requestKey?: string) {
  const settings = await getSettings()
  const quotationDate = data.quotationDate ?? today(settings.timezone)
  assertValidUntil(quotationDate, data.validUntil)
  await assertActiveCustomer(data.customerId)
  await assertSalesManager(data.salesManagerId)
  const { lines, totals } = await buildLines(items, settings)
  checkExpectedTotal("quotation", expectedGrandTotal, { lines, totals })

  const { id } = await db.$transaction(async (tx) => {
    const made = await documentMadeWith(tx, "Quotation", requestKey)
    if (made) return { id: made }
    // A quotation starts a sales order, in its branch; its invoices join that order (modules/sales/sales-overview).
    const order = await tx.salesOrder.create({
      data: { orderNumber: await nextDocumentNumber(tx, "SO", actor.branchId), branchId: actor.branchId, createdBy: actor.id },
    })
    const quotation = await tx.quotation.create({
      data: {
        ...data,
        quotationNumber: await nextDocumentNumber(tx, "QT", actor.branchId),
        requestKey,
        salesOrderId: order.id,
        quotationDate,
        ...totals,
        branchId: actor.branchId,
        createdBy: actor.id,
      },
    })
    await tx.quotationItem.createMany({ data: lines.map((line) => ({ ...line, quotationId: quotation.id, createdBy: actor.id })) })
    return quotation
  })
  return getQuotation(id)
}

// Sending `items` replaces every line and recalculates the totals, with the current product cost and VAT rate. A product
// that was already on the quotation keeps its list price.
// The customer and sales manager are checked only when they change, so an edit form can send them back unchanged after
// the customer was deleted or the manager removed from the dropdown.
// Each change needs its own permission (quotations.rules.permissions.ts), checked against `permissions`, the actor's.
export async function updateQuotation(
  id: number,
  { items, expectedGrandTotal, cancelReason, ...data }: UpdateQuotationBody,
  actor: Actor,
  permissions: readonly PermissionKey[],
) {
  const changesContent =
    items !== undefined || Object.entries(data).some(([key, value]) => value !== undefined && key !== "status" && key !== "isDeleted")
  const built = items && (await buildLines(items, await getSettings()))
  if (built) checkExpectedTotal("quotation", expectedGrandTotal, built)

  await db.$transaction(async (tx) => {
    // Locks the row, so two edits at once can't both replace the lines.
    await tx.$executeRaw`SELECT 1 FROM "Quotation" WHERE id = ${id} FOR UPDATE`
    const before = await tx.quotation.findUnique({
      where: { id },
      select: {
        status: true,
        isDeleted: true,
        customerId: true,
        salesManagerId: true,
        quotationDate: true,
        validUntil: true,
      },
    })
    if (!before) throw new NotFoundError("Quotation", String(id))
    const status = data.status === "cancelled" ? cancelledStatus(before.status) : data.status
    const after = { status: status ?? before.status, isDeleted: data.isDeleted ?? before.isDeleted }
    if (before.status === "cancelledAfterFinalized") throw new QuotationInvoicedError(id)
    if (before.status === "invoiceCreated" && after.status !== "cancelledAfterFinalized") throw new QuotationInvoicedError(id)
    if (before.status === "invoiceCreated") await assertInvoicesCancelled(tx, id)
    const missing = permissionsForChange(before, after, changesContent).find((key) => !permissions.includes(key))
    if (missing) throw new ForbiddenError(missing)
    const cancels = after.status !== before.status && cancelledStatuses.includes(after.status)
    if (cancels && !cancelReason) throw new BadRequestError("Give a reason for cancelling the quotation")
    if (!cancels && cancelReason) throw new BadRequestError("A reason is only given when cancelling the quotation")

    if ((changesContent || data.isDeleted === true) && !editableStatuses.includes(before.status)) throw new QuotationNotActiveError(id)
    assertValidUntil(data.quotationDate ?? before.quotationDate, data.validUntil === undefined ? before.validUntil : data.validUntil)
    if (data.customerId && data.customerId !== before.customerId) await assertActiveCustomer(data.customerId)
    if (data.salesManagerId && data.salesManagerId !== before.salesManagerId) await assertSalesManager(data.salesManagerId)

    const modified = { modifiedBy: actor.id, modifiedAt: new Date() }
    if (built) {
      // A product already on the quotation keeps the list price it was quoted against (null on lines saved before list
      // prices were kept), so an edit never makes today's product price look like the original one.
      const savedLines = await tx.quotationItem.findMany({
        where: { quotationId: id, isDeleted: false },
        select: { productId: true, listPrice: true },
      })
      const savedListPrices = new Map(savedLines.map((line) => [line.productId, line.listPrice]))
      const keptLines = built.lines.map((line) =>
        savedListPrices.has(line.productId) ? { ...line, listPrice: savedListPrices.get(line.productId) ?? null } : line,
      )
      await tx.quotationItem.updateMany({ where: { quotationId: id, isDeleted: false }, data: { isDeleted: true, ...modified } })
      await tx.quotationItem.createMany({ data: keptLines.map((line) => ({ ...line, quotationId: id, createdBy: actor.id })) })
    }
    await tx.quotation.update({
      where: { id },
      data: {
        ...data,
        status,
        ...built?.totals,
        ...confirmedBy(before.status, after.status, actor),
        ...(cancels && { cancelReason, cancelledBy: actor.id, cancelledAt: modified.modifiedAt }),
        ...modified,
      },
    })
  })
  return getQuotation(id)
}

/**
 * Only an active (or expired) quotation can be deleted. It's soft-deleted and its lines left as they are, so
 * `PATCH { isDeleted: false }` restores it as it was.
 */
export async function deleteQuotation(id: number, actor: Actor) {
  // The DELETE route already required QUOTATIONS.DELETE.
  await updateQuotation(id, { isDeleted: true }, actor, ["QUOTATIONS.DELETE"])
}

/**
 * The status a cancelled quotation gets: it keeps the confirmation it had (cancelledAfterCredit/Payment), so the
 * client still sees how far it got. Cancelling one that's already cancelled leaves it as it is.
 */
function cancelledStatus(current: QuotationStatus): QuotationStatus {
  switch (current) {
    case "creditConfirmed":
      return "cancelledAfterCredit"
    case "paymentConfirmed":
      return "cancelledAfterPayment"
    case "invoiceCreated":
      return "cancelledAfterFinalized"
    case "cancelledAfterCredit":
    case "cancelledAfterPayment":
      return current
    default:
      return "cancelled"
  }
}

/**
 * Who confirmed: the actor when the status becomes paymentConfirmed or creditConfirmed, nobody once it's active again.
 * Cancelling keeps it, like cancelledAfterCredit/Payment keep the confirmation.
 */
function confirmedBy(before: QuotationStatus, after: QuotationStatus, actor: Actor) {
  if (after === before) return {}
  if (after === "paymentConfirmed" || after === "creditConfirmed") return { confirmedById: actor.id }
  if (after === "active") return { confirmedById: null }
  return {}
}

/**
 * Each line ready to save (the product's title, price, cost and the line's VAT rate filled in, and its amounts), and
 * the quotation's totals and how they were worked out. The amounts come from documentAmounts, in whole cents.
 */
async function buildLines(items: QuotationItemInput[], settings: Settings) {
  const productIds = [...new Set(items.map((item) => item.productId))]
  const products = await db.product.findMany({
    where: { id: { in: productIds } },
    select: { id: true, sku: true, title: true, price: true, cost: true, vatRate: true, trackingType: true, isDeleted: true },
  })
  const byId = new Map(products.map((product) => [product.id, product]))
  // A serial-tracked product is on one line, as its invoice needs it (invoices.service.ts buildLines).
  const serialProducts = items.map((item) => byId.get(item.productId)).filter((product) => product?.trackingType === "serial")
  const twice = serialProducts.find((product, index) => serialProducts.indexOf(product) !== index)
  if (twice) throw new BadRequestError(`${twice.sku} is tracked by serial number: put all of it on one line`)

  const companyRate = toHundredths(new Prisma.Decimal(settings.vatRate))
  const inputs = items.map((item, index) => {
    const product = byId.get(item.productId)
    if (!product || product.isDeleted) throw new BadRequestError(`Line ${index + 1}: product ${item.productId} doesn't exist or is deleted`)
    const discountValue = roundMoney(item.discountValue)
    return {
      item,
      product,
      // What documentAmounts calculates with, in hundredths (cents, or hundredths of a %).
      quantity: BigInt(item.quantity),
      unitPrice: toHundredths(roundMoney(item.unitPrice ?? product.price)),
      discountType: item.discountType,
      discountValue: toHundredths(discountValue),
      vatRate: lineVatRate(settings.vatMethod, companyRate, product.vatRate === null ? null : toHundredths(product.vatRate)),
    }
  })

  const amounts = calculateAmounts(inputs)
  const lines = amounts.lines.map((line, index) => ({
    lineNo: index + 1,
    productId: line.product.id,
    description: line.item.description ?? line.product.title,
    quantity: line.item.quantity,
    unitPrice: fromHundredths(line.unitPrice),
    // Kept beside unitPrice, so a special price can be told from the product's own price later.
    listPrice: line.product.price,
    unitCost: line.product.cost,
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
    vatMethod: settings.vatMethod,
    calculationVersion: CALCULATION_VERSION,
  }
  return { lines, totals }
}

/** Locks the quotation's invoices (after the quotation, as making one does) and refuses while one isn't cancelled. */
async function assertInvoicesCancelled(tx: Prisma.TransactionClient, quotationId: number) {
  await tx.$executeRaw`SELECT 1 FROM "Invoice" WHERE "quotationId" = ${quotationId} ORDER BY id FOR UPDATE`
  const live = await tx.invoice.findFirst({
    where: { quotationId, status: { notIn: cancelledInvoiceStatuses } },
    select: { invoiceNumber: true, draftNumber: true },
  })
  if (live) throw new QuotationInvoiceNotCancelledError(live.invoiceNumber ?? live.draftNumber)
}

function assertValidUntil(quotationDate: Date, validUntil: Date | null | undefined) {
  if (validUntil && validUntil < quotationDate) throw new BadRequestError("validUntil can't be before the quotation date")
}

async function assertActiveCustomer(id: string) {
  const customer = await db.customer.findUnique({ where: { id }, select: { isDeleted: true } })
  if (!customer || customer.isDeleted) throw new BadRequestError(`Customer ${id} doesn't exist or is deleted`)
}

async function assertSalesManager(id: string) {
  if (!(await isDropdownUser("SALES_MANAGER", id))) {
    throw new BadRequestError(`User ${id} isn't one of the sales managers (Admin → Dropdowns)`)
  }
}
