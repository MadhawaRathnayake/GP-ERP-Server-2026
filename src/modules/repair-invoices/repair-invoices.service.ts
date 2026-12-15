import { Prisma, type InvoiceStatus, type RepairReceivedNoteStatus, type RepairStatus } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { BadRequestError, ForbiddenError, NotFoundError } from "#http/errors.js"
import { paginate } from "#http/pagination.js"
import type { Actor } from "#security/auth.plugin.js"
import type { PermissionKey } from "#security/permissions.js"
import { addMonths, paymentProblems } from "#modules/invoices/invoices.rules.js"
import { assertActiveCustomer } from "#modules/invoices/invoices.service.js"
import { nextDocumentNumber } from "#modules/numbers/numbers.service.js"
import { lineAmounts, roundMoney } from "#modules/quotations/quotations.amounts.js"
import { searchWords } from "#modules/quotations/quotations.schema.js"
import { recordJobEvent } from "#modules/repair-received-notes/repair-received-notes.history.js"
import { RepairStatusError } from "#modules/repairs/repairs.errors.js"
import { livePick } from "#modules/repairs/repairs.parts.js"
import { getSettings, today } from "#modules/settings/settings.service.js"
import { ConfirmationMismatchError, RepairInvoiceExistsError, RepairInvoiceStatusError } from "./repair-invoices.errors.js"
import {
  ALLOWED_FROM,
  changesPrices,
  confirmationProblem,
  LIVE_STATUSES,
  OPEN_STATUSES,
  partPrices,
  repairInvoiceTotals,
  type PartPrice,
} from "./repair-invoices.rules.js"
import type { CreateRepairInvoiceBody, ListRepairInvoicesQuery, UpdateRepairInvoiceBody } from "./repair-invoices.schema.js"

// Repair invoices (docs/plans/after-sales.md step 5, D22): the invoice of a completed repair, an `Invoice` of type
// service with `repairId`, numbered like every invoice. Its lines are the repair's spare parts (priced from the product,
// editable on the draft, no discounts) and its service charge (the repair's, editable on the draft), each with VAT. It
// moves no stock: the parts left stock when the repair was completed (D19), so it has no delivery note and no serial
// scans (the repair's units are shown with it). Its draft is the customer's price; once paid, or credit is agreed, it is
// confirmed (payment or credit; undone back to draft), then finalizing it issues the job (repair and note `issued`), and
// cancelling a finalized one takes the job back to completed / repairCompleted. Every change
// is written to the job's history, in one transaction (D9). Locks, in this order: the note, the repair, the invoice.

const person = { select: { id: true, name: true } } as const
const noteItems = { where: { isDeleted: false }, orderBy: { lineNo: "asc" }, select: { model: true, serialNumber: true } } as const

const noteSummary = {
  id: true,
  repairReceivedNoteNumber: true,
  status: true,
  isNonGp: true,
  customerName: true,
  items: noteItems,
} satisfies Prisma.RepairReceivedNoteSelect

const summaryInclude = {
  customer: { select: { id: true, code: true, name: true } },
  repair: { select: { id: true, repairNumber: true, status: true, repairReceivedNote: { select: noteSummary } } },
  creator: person,
} satisfies Prisma.InvoiceInclude

// The detail also carries what the printed invoice shows: the customer's address, the repair and the item repaired.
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
  repair: {
    select: {
      id: true,
      repairNumber: true,
      status: true,
      reportDate: true,
      technician: person,
      errorDescription: true,
      repairTypes: true,
      completedAt: true,
      repairReceivedNote: { select: { ...noteSummary, receivedAt: true, customerPhone: true, requesterName: true } },
      picks: { where: livePick, orderBy: { id: "asc" }, select: { productId: true, serialItem: { select: { serialNumber: true } } } },
    },
  },
  confirmer: person,
  finalizer: person,
  canceller: person,
} satisfies Prisma.InvoiceInclude

// Repair invoices only: every other invoice has no repair.
const isRepairInvoice = { repairId: { not: null } } satisfies Prisma.InvoiceWhereInput

export async function listRepairInvoices({ q, since, status, ...page }: ListRepairInvoicesQuery) {
  const where: Prisma.InvoiceWhereInput = {
    AND: [
      // Every word must match one of these.
      ...searchWords(q).map((word) => {
        const contains = { contains: word, mode: "insensitive" as const }
        return {
          OR: [
            { invoiceNumber: contains },
            { draftNumber: contains },
            { customer: { OR: [{ code: contains }, { name: contains }] } },
            { repair: { is: { repairNumber: contains } } },
            { repair: { is: { repairReceivedNote: { repairReceivedNoteNumber: contains } } } },
          ],
        }
      }),
      // One not finalized yet still needs someone, so it stays in a list however old it is.
      since ? { OR: [{ createdAt: { gte: since } }, { status: { in: [...OPEN_STATUSES] } }] } : {},
    ],
    ...isRepairInvoice,
    ...(status && { status }),
    isDeleted: false,
  }
  const { data, total } = await paginate(
    page,
    (args) => db.invoice.findMany({ where, include: summaryInclude, orderBy: { id: "desc" }, ...args }),
    () => db.invoice.count({ where }),
  )
  return { data: data.map(asRepairInvoice), total }
}

/** List rows of just these repair invoices, e.g. the ones a live `repairInvoice` event named (other invoices are left out). */
export async function listRepairInvoicesByIds(ids: number[]) {
  const rows = await db.invoice.findMany({ where: { id: { in: ids }, ...isRepairInvoice, isDeleted: false }, include: summaryInclude, orderBy: { id: "desc" } })
  return rows.map(asRepairInvoice)
}

export async function getRepairInvoice(id: number) {
  const invoice = await db.invoice.findUnique({ where: { id }, include: detailInclude })
  if (!invoice || invoice.isDeleted || !invoice.repair) throw new NotFoundError("Repair invoice", String(id))
  const { picks, ...repair } = invoice.repair
  return {
    ...asRepairInvoice({ ...invoice, repair }),
    repair: { ...repair, units: picks.map((pick) => ({ productId: pick.productId, serialNumber: pick.serialItem.serialNumber })) },
  }
}

/**
 * A draft invoice for a completed repair without one (409 REPAIR_STATUS, REPAIR_INVOICE_EXISTS). The customer is the
 * note's when not sent (a non-GP note has none: 400); the parts and the charge are priced as D22 says.
 */
export async function createRepairInvoice(
  { repairId, customerId, prices, serviceCharge, dueDate, ...data }: CreateRepairInvoiceBody,
  actor: Actor,
  granted: readonly PermissionKey[],
) {
  const settings = await getSettings()
  const { id } = await db.$transaction(async (tx) => {
    const { note, repair } = await lockJob(tx, repairId)
    if (repair.status !== "completed") throw new RepairStatusError(repair.repairNumber, repair.status, "invoiced")
    const existing = await liveInvoiceOf(tx, repairId)
    if (existing) throw new RepairInvoiceExistsError(repair.repairNumber, existing.invoiceNumber ?? existing.draftNumber)
    const billed = customerId ?? note.customerId
    if (!billed) throw new BadRequestError("Pick the customer to bill: an item that isn't Gunda Power's has no customer record", { fields: { customerId: "Required" } })
    await assertActiveCustomer(billed)

    const taxRate = new Prisma.Decimal(settings.vatRate)
    const lines = await buildLines(tx, repairId, prices, [], taxRate, { charge: serviceCharge, keptCharge: repair.serviceCharge!, granted })
    const charge = serviceCharge ?? repair.serviceCharge!
    const invoice = await tx.invoice.create({
      data: {
        ...data,
        draftNumber: await nextDocumentNumber(tx, "IN", actor.branchId, { draft: true }),
        type: "service",
        repairId,
        customerId: billed,
        salesManagerId: actor.id, // D22: who makes it
        dueDate: dueDate ?? today(settings.timezone),
        serviceCharge: charge,
        serviceTaxRate: taxRate,
        ...repairInvoiceTotals(lines, charge, taxRate),
        branchId: actor.branchId,
        createdBy: actor.id,
      },
    })
    await tx.invoiceItem.createMany({ data: lines.map((line) => ({ ...line, invoiceId: invoice.id, createdBy: actor.id })) })
    await recordJob(tx, { note, repair }, "invoiceCreated", { note: note.status, repair: repair.status }, actor)
    return invoice
  })
  return getRepairInvoice(id)
}

/**
 * Drafts only. Sending `prices` or `serviceCharge` prices every line again with the current product cost and VAT rate;
 * a part whose price isn't sent keeps its own.
 */
export async function updateRepairInvoice(
  id: number,
  { prices, serviceCharge, ...data }: UpdateRepairInvoiceBody,
  actor: Actor,
  granted: readonly PermissionKey[],
) {
  const { vatRate } = await getSettings()
  if (data.customerId !== undefined) await assertActiveCustomer(data.customerId)

  await db.$transaction(async (tx) => {
    const { invoice } = await lockInvoice(tx, id)
    assertStatus(invoice, "edit", "edited (undo its confirmation first)")
    assertPayment(data.paymentMethod ?? invoice.paymentMethod, data.paymentDetails === undefined ? invoice.paymentDetails : data.paymentDetails)

    const modified = { modifiedBy: actor.id, modifiedAt: new Date() }
    let pricing = {}
    if (prices !== undefined || serviceCharge !== undefined) {
      const taxRate = new Prisma.Decimal(vatRate)
      const current = await tx.invoiceItem.findMany({ where: { invoiceId: id, isDeleted: false }, select: { productId: true, unitPrice: true } })
      const lines = await buildLines(tx, invoice.repairId, prices ?? [], current, taxRate, { charge: serviceCharge, keptCharge: invoice.serviceCharge!, granted })
      const charge = serviceCharge ?? invoice.serviceCharge!
      await tx.invoiceItem.updateMany({ where: { invoiceId: id, isDeleted: false }, data: { isDeleted: true, ...modified } })
      await tx.invoiceItem.createMany({ data: lines.map((line) => ({ ...line, invoiceId: id, createdBy: actor.id })) })
      pricing = { serviceCharge: charge, serviceTaxRate: taxRate, ...repairInvoiceTotals(lines, charge, taxRate) }
    }
    await tx.invoice.update({ where: { id }, data: { ...data, ...pricing, ...modified } })
  })
  return getRepairInvoice(id)
}

/** A draft's payment or credit confirmed, when its payment method fits (confirmationProblem). */
export async function confirmRepairInvoice(id: number, kind: "payment" | "credit", actor: Actor) {
  await db.$transaction(async (tx) => {
    const { note, repair, invoice } = await lockInvoice(tx, id)
    assertStatus(invoice, "confirm", `${kind} confirmed`)
    const problem = confirmationProblem(kind, invoice.paymentMethod)
    if (problem) throw new ConfirmationMismatchError(problem)

    const now = new Date()
    await tx.invoice.update({
      where: { id },
      data: { status: `${kind}Confirmed`, confirmedBy: actor.id, confirmedAt: now, modifiedBy: actor.id, modifiedAt: now },
    })
    await recordJob(tx, { note, repair }, `${kind}Confirmed`, { note: note.status, repair: repair.status }, actor)
  })
  return getRepairInvoice(id)
}

/** A confirmed invoice back to draft, so it can be edited. */
export async function undoRepairInvoiceConfirmation(id: number, actor: Actor) {
  await db.$transaction(async (tx) => {
    const { note, repair, invoice } = await lockInvoice(tx, id)
    assertStatus(invoice, "undoConfirmation", "undone")
    await tx.invoice.update({
      where: { id },
      data: { status: "draft", confirmedBy: null, confirmedAt: null, modifiedBy: actor.id, modifiedAt: new Date() },
    })
    await recordJob(tx, { note, repair }, "confirmationUndone", { note: note.status, repair: repair.status }, actor)
  })
  return getRepairInvoice(id)
}

/** Gives a confirmed invoice its number and starts each part's warranty; the repair and its note become issued. */
export async function finalizeRepairInvoice(id: number, actor: Actor) {
  const settings = await getSettings()
  await db.$transaction(async (tx) => {
    const { note, repair, invoice } = await lockInvoice(tx, id)
    assertStatus(invoice, "finalize", "finalized")
    if (repair.status !== "completed") throw new RepairStatusError(repair.repairNumber, repair.status, "issued")
    assertPayment(invoice.paymentMethod, invoice.paymentDetails)

    // In the invoice's branch, so the number matches the document whoever finalizes it.
    const invoiceNumber = await nextDocumentNumber(tx, "IN", invoice.branchId)
    const day = today(settings.timezone)
    const items = await tx.invoiceItem.findMany({ where: { invoiceId: id, isDeleted: false }, select: { id: true, warrantyMonths: true } })
    for (const item of items) {
      await tx.invoiceItem.update({ where: { id: item.id }, data: { warrantyEndsAt: item.warrantyMonths > 0 ? addMonths(day, item.warrantyMonths) : null } })
    }
    const now = new Date()
    await tx.invoice.update({
      where: { id },
      data: { status: "finalized", invoiceNumber, finalizedBy: actor.id, finalizedAt: now, modifiedBy: actor.id, modifiedAt: now },
    })
    await recordJob(tx, { note, repair }, "issued", { note: "issued", repair: "issued" }, actor)
  })
  return getRepairInvoice(id)
}

/**
 * Cancels a draft or confirmed invoice (→ cancelled) or a finalized one (→ cancelledAfterFinalized), with a reason kept in the job's
 * history. A finalized one takes the repair back to completed and its note to repairCompleted, so the repair can be
 * invoiced again, reopened or its job cancelled. No stock moves: the parts stay used by the repair.
 */
export async function cancelRepairInvoice(id: number, reason: string, actor: Actor) {
  await db.$transaction(async (tx) => {
    const { note, repair, invoice } = await lockInvoice(tx, id)
    assertStatus(invoice, "cancel", "cancelled")
    const wasFinalized = invoice.status === "finalized"

    const now = new Date()
    await tx.invoice.update({
      where: { id },
      data: { status: wasFinalized ? "cancelledAfterFinalized" : "cancelled", cancelledBy: actor.id, cancelledAt: now, modifiedBy: actor.id, modifiedAt: now },
    })
    const after = wasFinalized ? ({ note: "repairCompleted", repair: "completed" } as const) : { note: note.status, repair: repair.status }
    await recordJob(tx, { note, repair }, "invoiceCancelled", after, actor, reason)
  })
  return getRepairInvoice(id)
}

// ─── Helpers ───

type Tx = Prisma.TransactionClient
type Job = { note: { id: number; status: RepairReceivedNoteStatus; customerId: string | null }; repair: { id: number; repairNumber: string; status: RepairStatus; serviceCharge: Prisma.Decimal | null } }

/** A list row as the API shows it: a repair invoice always has its repair. */
function asRepairInvoice<T extends { repairId: number | null; repair: object | null }>(invoice: T) {
  return { ...invoice, repairId: invoice.repairId!, repair: invoice.repair! }
}

/** Locks the repair's note, then the repair (the order every repair job change locks them in), and returns both. */
async function lockJob(tx: Tx, repairId: number): Promise<Job> {
  const found = await tx.repair.findUnique({ where: { id: repairId }, select: { repairReceivedNoteId: true, isDeleted: true } })
  if (!found || found.isDeleted) throw new NotFoundError("Repair", String(repairId))
  await tx.$executeRaw`SELECT 1 FROM "RepairReceivedNote" WHERE id = ${found.repairReceivedNoteId} FOR UPDATE`
  await tx.$executeRaw`SELECT 1 FROM "Repair" WHERE id = ${repairId} FOR UPDATE`
  const note = await tx.repairReceivedNote.findUniqueOrThrow({ where: { id: found.repairReceivedNoteId }, select: { id: true, status: true, customerId: true } })
  const repair = await tx.repair.findUniqueOrThrow({ where: { id: repairId }, select: { id: true, repairNumber: true, status: true, serviceCharge: true } })
  return { note, repair }
}

/** Locks the invoice's job, then the invoice, and returns all three. 404 for an invoice that isn't a repair invoice. */
async function lockInvoice(tx: Tx, id: number) {
  const found = await tx.invoice.findUnique({ where: { id }, select: { repairId: true, isDeleted: true } })
  if (!found || found.isDeleted || found.repairId === null) throw new NotFoundError("Repair invoice", String(id))
  const job = await lockJob(tx, found.repairId)
  await tx.$executeRaw`SELECT 1 FROM "Invoice" WHERE id = ${id} FOR UPDATE`
  const invoice = await tx.invoice.findUniqueOrThrow({
    where: { id },
    select: { status: true, draftNumber: true, invoiceNumber: true, repairId: true, branchId: true, serviceCharge: true, paymentMethod: true, paymentDetails: true },
  })
  return { ...job, invoice: { ...invoice, repairId: found.repairId } }
}

/** The repair's invoice that isn't cancelled, or null. */
function liveInvoiceOf(tx: Tx, repairId: number) {
  return tx.invoice.findFirst({ where: { repairId, status: { in: [...LIVE_STATUSES] } }, select: { draftNumber: true, invoiceNumber: true } })
}

/** 409 REPAIR_INVOICE_STATUS unless the invoice is in a status the action is allowed from (ALLOWED_FROM). */
function assertStatus(
  invoice: { status: InvoiceStatus; draftNumber: string; invoiceNumber: string | null },
  action: keyof typeof ALLOWED_FROM,
  words: string,
) {
  if (!(ALLOWED_FROM[action] as readonly InvoiceStatus[]).includes(invoice.status)) {
    throw new RepairInvoiceStatusError(invoice.invoiceNumber ?? invoice.draftNumber, invoice.status, words)
  }
}

/** 400 when the payment fields don't fit (a repair is invoiced once paid, so the method is required). */
function assertPayment(method: Parameters<typeof paymentProblems>[1], details: string | null) {
  const problems = paymentProblems("service", method, details)
  if (Object.keys(problems).length > 0) throw new BadRequestError(Object.values(problems).join(". "), { fields: problems })
}

/**
 * One line per spare part of the repair, in its order: the quantity used, the price (partPrices), the product's title,
 * cost and warranty, the part's tracking type, the VAT rate, no discount, and its amounts as a sales line has them. 403 when they or the service
 * charge change the prices and the user may not (changesPrices).
 */
async function buildLines(
  tx: Tx,
  repairId: number,
  sent: readonly PartPrice[],
  current: readonly PartPrice[],
  taxRate: Prisma.Decimal,
  guard: { charge: Prisma.Decimal | undefined; keptCharge: Prisma.Decimal; granted: readonly PermissionKey[] },
) {
  const parts = await tx.repairPart.findMany({
    where: { repairId, isDeleted: false },
    orderBy: { lineNo: "asc" },
    select: { productId: true, quantity: true, trackingType: true, product: { select: { title: true, price: true, cost: true, warrantyMonths: true } } },
  })
  const productPrices = parts.map((part) => ({ productId: part.productId, price: part.product.price }))
  const priced = partPrices(productPrices, sent, current)
  if ("problem" in priced) throw new BadRequestError(priced.problem, { fields: { prices: priced.problem } })
  if (changesPrices(productPrices, sent, current, guard.charge, guard.keptCharge) && !guard.granted.includes("REPAIR_INVOICES.CHANGE_PRICES")) {
    throw new ForbiddenError(
      "REPAIR_INVOICES.CHANGE_PRICES",
      "You may not change the prices: the parts keep their price and the repair its service charge. Ask someone who may",
    )
  }

  return parts.map((part, index) => {
    const linePricing = {
      quantity: part.quantity,
      unitPrice: roundMoney(priced.prices[index]!),
      discountType: "none" as const,
      discountValue: new Prisma.Decimal(0),
      taxRate,
    }
    return {
      lineNo: index + 1,
      productId: part.productId,
      description: part.product.title,
      unitCost: part.product.cost,
      warrantyMonths: part.product.warrantyMonths,
      trackingType: part.trackingType,
      ...linePricing,
      ...lineAmounts(linePricing),
    }
  })
}

/**
 * Moves the repair and its note to their new statuses (the same ones when the step doesn't change them, which still
 * tells open pages through their live events) and writes the step to the job's history.
 */
async function recordJob(
  tx: Tx,
  { note, repair }: Job,
  action: "invoiceCreated" | "paymentConfirmed" | "creditConfirmed" | "confirmationUndone" | "issued" | "invoiceCancelled",
  to: { note: RepairReceivedNoteStatus; repair: RepairStatus },
  actor: Actor,
  reason?: string,
) {
  const modified = { modifiedBy: actor.id, modifiedAt: new Date() }
  await tx.repair.update({ where: { id: repair.id }, data: { status: to.repair, ...modified } })
  await tx.repairReceivedNote.update({ where: { id: note.id }, data: { status: to.note, ...modified } })
  await recordJobEvent(tx, { repairReceivedNoteId: note.id, repairId: repair.id, action, fromStatus: note.status, toStatus: to.note, reason }, actor)
}
