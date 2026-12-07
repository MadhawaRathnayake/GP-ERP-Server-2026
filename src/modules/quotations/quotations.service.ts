import { Prisma, type QuotationStatus, type SalesDocumentType } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { BadRequestError, ForbiddenError, NotFoundError } from "#http/errors.js"
import { paginate } from "#http/pagination.js"
import type { Actor } from "#security/auth.plugin.js"
import type { PermissionKey } from "#security/permissions.js"
import { dropdownUsers, isDropdownUser } from "#modules/dropdowns/dropdowns.service.js"
import { nextDocumentNumber } from "#modules/numbers/numbers.service.js"
import { getSettings, today } from "#modules/settings/settings.service.js"
import { lineAmounts, quotationTotals, roundMoney, serviceTotals } from "./quotations.amounts.js"
import { QuotationInvoicedError, QuotationNotActiveError } from "./quotations.errors.js"
import { permissionsForChange } from "./quotations.permissions.js"
import { assertReferencesFit, referenceNumbers } from "./quotations.references.js"
import { contentProblems, fieldsNotAllowed, FIELDS_OF_TYPE, type QuotationContent } from "./quotations.types.js"
import { searchWords, type CreateQuotationBody, type ListQuotationsQuery, type QuotationItemInput, type UpdateQuotationBody } from "./quotations.schema.js"

// A quotation and its lines are saved together. The server works out every amount from the lines (quotations.amounts.ts)
// and copies the product's cost and the VAT rate onto each line, so a saved quotation never changes when they do.
// Saving new lines soft-deletes the old ones. Only an active quotation can be edited or deleted; its status can change
// until it's invoiceCreated, after which nothing can.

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
const openQuotationStatuses: QuotationStatus[] = ["active", "creditConfirmed", "paymentConfirmed"]

export function listQuotations({ q, since, customerId, salesManagerId, status, type, from, to, includeDeleted, ...page }: ListQuotationsQuery) {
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
    ...(type && { type }),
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

export async function createQuotation({ items, ...data }: CreateQuotationBody, actor: Actor) {
  const { timezone, vatRate } = await getSettings()
  const quotationDate = data.quotationDate ?? today(timezone)
  assertValidUntil(quotationDate, data.validUntil)
  await assertActiveCustomer(data.customerId)
  await assertSalesManager(data.salesManagerId)
  const lines = await buildLines(items, vatRate)

  const { id } = await db.$transaction(async (tx) => {
    await assertReferencesFit({ oldInvoiceId: data.oldInvoiceId, oldSerialItemId: data.oldSerialItemId }, tx)
    // A quotation starts a sales order, in its branch; its invoices join that order (modules/sales-orders).
    const order = await tx.salesOrder.create({
      data: { orderNumber: await nextDocumentNumber(tx, "SO", actor.branchId), branchId: actor.branchId, createdBy: actor.id },
    })
    const quotation = await tx.quotation.create({
      data: {
        ...data,
        quotationNumber: await nextDocumentNumber(tx, "QT", actor.branchId),
        salesOrderId: order.id,
        ...(await referenceNumbers(data, tx)),
        quotationDate,
        ...pricing(data.type, data.serviceCharge, lines, vatRate),
        branchId: actor.branchId,
        createdBy: actor.id,
      },
    })
    await tx.quotationItem.createMany({ data: lines.map((line) => ({ ...line, quotationId: quotation.id, createdBy: actor.id })) })
    return quotation
  })
  return getQuotation(id)
}

// Sending `items` replaces every line and recalculates the totals, with the current product cost and VAT rate. A service
// quotation's totals are recalculated, with the current VAT rate, whenever its type, charge or lines are sent.
// The customer and sales manager are checked only when they change, so an edit form can send them back unchanged after
// the customer was deleted or the manager removed from the dropdown.
// Each change needs its own permission (quotations.permissions.ts), checked against `permissions`, the actor's.
export async function updateQuotation(
  id: number,
  { items, ...data }: UpdateQuotationBody,
  actor: Actor,
  permissions: readonly PermissionKey[],
) {
  const changesContent =
    items !== undefined || Object.entries(data).some(([key, value]) => value !== undefined && key !== "status" && key !== "isDeleted")
  const { vatRate } = await getSettings()
  const lines = items && (await buildLines(items, vatRate))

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
        type: true,
        repairReceiveNoteId: true,
        troubleshootId: true,
        oldInvoiceId: true,
        oldSerialItemId: true,
        productModel: true,
        serviceCharge: true,
        isPreOrdered: true,
      },
    })
    if (!before) throw new NotFoundError("Quotation", String(id))
    if (before.status === "invoiceCreated") throw new QuotationInvoicedError(id)

    const status = data.status === "cancelled" ? cancelledStatus(before.status) : data.status
    const after = { status: status ?? before.status, isDeleted: data.isDeleted ?? before.isDeleted }
    const missing = permissionsForChange(before, after, changesContent).find((key) => !permissions.includes(key))
    if (missing) throw new ForbiddenError(missing)


    if ((changesContent || data.isDeleted === true) && before.status !== "active") throw new QuotationNotActiveError(id)
    assertValidUntil(data.quotationDate ?? before.quotationDate, data.validUntil === undefined ? before.validUntil : data.validUntil)
    if (data.customerId && data.customerId !== before.customerId) await assertActiveCustomer(data.customerId)
    if (data.salesManagerId && data.salesManagerId !== before.salesManagerId) await assertSalesManager(data.salesManagerId)
    // Against the saved values: changing the type means sending null for the fields the new type can't have.
    assertTypeFields(data.type ?? before.type, { ...before, ...data })
    // The links must fit each other; checked again whenever one of them changes.
    const links = {
      oldInvoiceId: data.oldInvoiceId === undefined ? before.oldInvoiceId : data.oldInvoiceId,
      oldSerialItemId: data.oldSerialItemId === undefined ? before.oldSerialItemId : data.oldSerialItemId,
    }
    if (links.oldInvoiceId !== before.oldInvoiceId || links.oldSerialItemId !== before.oldSerialItemId) await assertReferencesFit(links, tx)
    const type = data.type ?? before.type
    const serviceCharge = data.serviceCharge === undefined ? before.serviceCharge : data.serviceCharge
    assertContent(type, {
      lineCount: lines ? lines.length : await tx.quotationItem.count({ where: { quotationId: id, isDeleted: false } }),
      hasServiceCharge: serviceCharge !== null,
      isPreOrdered: data.isPreOrdered ?? before.isPreOrdered,
    })
    const repriced = lines !== undefined || data.type !== undefined || data.serviceCharge !== undefined
    // A link's number is copied when the link changes; an unchanged one keeps its number (imported old-system text
    // stays), and a type that can't have it clears it.
    const references = await referenceNumbers(
      {
        oldInvoiceId: data.oldInvoiceId === before.oldInvoiceId ? undefined : data.oldInvoiceId,
        oldSerialItemId: data.oldSerialItemId === before.oldSerialItemId ? undefined : data.oldSerialItemId,
      },
      tx,
    )
    if (!FIELDS_OF_TYPE[type].includes("oldInvoiceId")) references.oldInvoiceNumber = null
    if (!FIELDS_OF_TYPE[type].includes("oldSerialItemId")) references.oldSerialNumber = null

    const modified = { modifiedBy: actor.id, modifiedAt: new Date() }
    if (lines) {
      await tx.quotationItem.updateMany({ where: { quotationId: id, isDeleted: false }, data: { isDeleted: true, ...modified } })
      await tx.quotationItem.createMany({ data: lines.map((line) => ({ ...line, quotationId: id, createdBy: actor.id })) })
    }
    await tx.quotation.update({
      where: { id },
      data: {
        ...data,
        ...references,
        status,
        ...(repriced && pricing(type, serviceCharge, lines ?? [], vatRate)),
        ...confirmedBy(before.status, after.status, actor),
        ...modified,
      },
    })
  })
  return getQuotation(id)
}

/**
 * Only an active quotation can be deleted. It's soft-deleted and its lines left as they are, so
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
    case "cancelledAfterCredit":
    case "cancelledAfterPayment":
    case "autoCancelled":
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

/** Each line with the product's title, price and cost filled in, the VAT rate, and its amounts. */
async function buildLines(items: QuotationItemInput[], vatRate: number) {
  const productIds = [...new Set(items.map((item) => item.productId))]
  const products = await db.product.findMany({
    where: { id: { in: productIds } },
    select: { id: true, sku: true, title: true, price: true, cost: true, trackingType: true, isDeleted: true },
  })
  const byId = new Map(products.map((product) => [product.id, product]))
  const taxRate = new Prisma.Decimal(vatRate)
  // A serial-tracked product is on one line, as its invoice needs it (invoices.service.ts buildLines).
  const serialProducts = items.map((item) => byId.get(item.productId)).filter((product) => product?.trackingType === "serial")
  const twice = serialProducts.find((product, index) => serialProducts.indexOf(product) !== index)
  if (twice) throw new BadRequestError(`${twice.sku} is tracked by serial number: put all of it on one line`)

  return items.map((item, index) => {
    const lineNo = index + 1
    const product = byId.get(item.productId)
    if (!product || product.isDeleted) throw new BadRequestError(`Line ${lineNo}: product ${item.productId} doesn't exist or is deleted`)
    const pricing = {
      quantity: item.quantity,
      unitPrice: roundMoney(item.unitPrice ?? product.price),
      discountType: item.discountType,
      discountValue: roundMoney(item.discountValue),
      taxRate,
    }
    const amounts = lineAmounts(pricing)
    if (amounts.discountAmount.gt(amounts.subtotal)) throw new BadRequestError(`Line ${lineNo}: the discount is more than the line subtotal`)
    return {
      lineNo,
      productId: product.id,
      description: item.description ?? product.title,
      unitCost: product.cost,
      ...pricing,
      ...amounts,
    }
  })
}

/** The totals, and the service VAT rate: from the service charge on a service quotation, from the lines otherwise. */
function pricing(
  type: SalesDocumentType,
  serviceCharge: Prisma.Decimal | null,
  lines: Parameters<typeof quotationTotals>[0],
  vatRate: number,
) {
  if (type === "service" && serviceCharge) {
    const taxRate = new Prisma.Decimal(vatRate)
    return { ...serviceTotals(serviceCharge, taxRate), serviceTaxRate: taxRate }
  }
  return { ...quotationTotals(lines), serviceTaxRate: null }
}

function assertContent(type: SalesDocumentType, content: QuotationContent) {
  const problems = contentProblems(type, content)
  if (Object.keys(problems).length > 0) throw new BadRequestError(Object.values(problems).join(". "), { fields: problems })
}

function assertTypeFields(type: SalesDocumentType, values: Parameters<typeof fieldsNotAllowed>[1]) {
  const fields = fieldsNotAllowed(type, values)
  if (fields.length > 0) throw new BadRequestError(`A ${type} quotation can't have ${fields.join(", ")}`, { fields })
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
