import { Prisma, type InvoiceStatus } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { BadRequestError, ForbiddenError, NotFoundError } from "#http/errors.js"
import { paginate, searchWords } from "#http/pagination.js"
import type { Actor } from "#security/auth.plugin.js"
import type { PermissionKey } from "#security/permissions.js"
import { assertPayment } from "#modules/sales/invoices/invoices.rules.js"
import { releasePicksBeyondLines, releaseSerial, scanSerial } from "#modules/sales/invoices/invoices.service.serials.js"
import { assertActiveCustomer, createDeliveryNote } from "#modules/sales/invoices/invoices.service.js"
import { trackingTypesOnDraft } from "#modules/sales/invoices/invoices.service.lines.js"
import { cancelStock, finalizeStock } from "#modules/sales/invoices/invoices.service.stock.js"
import type { ScanSerialBody } from "#modules/sales/invoices/invoices.schema.js"
import { nextDocumentNumber } from "#modules/system/numbers/numbers.service.js"
import { ConfirmationMismatchError } from "#modules/after-sales/repair-invoices/repair-invoices.errors.js"
import { confirmationProblem } from "#modules/after-sales/repair-invoices/repair-invoices.rules.js"
import { getSettings, today } from "#modules/admin/settings/settings.service.js"
import { TroubleshootStatusError } from "#modules/after-sales/troubleshoots/troubleshoots.errors.js"
import { allows, awaitingInvoice } from "#modules/after-sales/troubleshoots/troubleshoots.rules.js"
import { claimRow, faultyWarrantyEnd, lockClaim, lockInvoice, markFaultyUnit, recordClaim, type Claim, type Tx } from "./warranty-invoices.service.claims.js"
import { WarrantyChoiceError, WarrantyInvoiceExistsError, WarrantyInvoiceStatusError } from "./warranty-invoices.errors.js"
import { buildLines, currentLines, feePricing } from "./warranty-invoices.service.lines.js"
import { ALLOWED_FROM, canFinalize, changesFee, LIVE_STATUSES, OPEN_STATUSES, warrantyEnd, type warrantyInvoiceTotals } from "./warranty-invoices.rules.js"
import type { CreateWarrantyInvoiceBody, ListWarrantyInvoicesQuery, UpdateWarrantyInvoiceBody } from "./warranty-invoices.schema.js"
import { documentMadeWith } from "#http/requestKey.js"

// Warranty invoices (docs/plans/after-sales.md step 9, D5, D6, D24, D26): every warranty claim is issued on one, even a
// free one. An `Invoice` of type warranty with `warrantyClaimId`, made from an emailed Troubleshoot: its lines are the
// replacement products at 0.00, each with the warranty the unit gets (D24), and the claim's fee, if any, is its charge
// (VAT at the settings' rate unless the user leaves it off). The replacement units are scanned on the draft as on a
// sales invoice (invoices.service.serials.ts). A 0.00 invoice is finalized from its draft; one with a fee once its payment or
// credit is confirmed. Finalizing sells the units on it, commits their stock and makes its delivery note, as a sales
// invoice does (invoices.service.stock.ts, finalizeStock), and the claim becomes invoiced; issuing that note
// (modules/sales/delivery-notes) issues the claim (issueWarrantyClaim) and marks the faulty unit replaced. Cancelling a
// finalized one (Reverse issue) gives the stock and units back (cancelStock) and the claim goes back to waiting for its
// invoice (awaitingInvoice).
// Every step is in the claim's history, in one transaction (D9). Locks, in this order: the claim, the invoice, then the
// products and units.

const person = { select: { id: true, name: true } } as const

const claimSummary = {
  id: true,
  troubleshootNumber: true,
  status: true,
  isNonGp: true,
  customerName: true,
  serialNumber: true,
  model: true,
} satisfies Prisma.TroubleshootSelect

const summaryInclude = {
  customer: { select: { id: true, code: true, name: true } },
  warrantyClaim: { select: claimSummary },
  creator: person,
} satisfies Prisma.InvoiceInclude

// The detail also carries what the printed invoice shows and what the warranty choice is measured against.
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
  warrantyClaim: {
    select: {
      ...claimSummary,
      faultyUnitReceived: true,
      letterReceived: true,
      productId: true,
      oldInvoiceId: true,
      oldInvoice: { select: { finalizedAt: true } },
    },
  },
  deliveryNotes: { orderBy: { id: "desc" }, take: 1, select: { id: true, deliveryNoteNumber: true, status: true } },
  confirmer: person,
  finalizer: person,
  canceller: person,
} satisfies Prisma.InvoiceInclude

// Warranty claims' invoices only.
const isWarrantyInvoice = { warrantyClaimId: { not: null } } satisfies Prisma.InvoiceWhereInput

export async function listWarrantyInvoices({ q, since, status, ...page }: ListWarrantyInvoicesQuery) {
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
            { warrantyClaim: { is: { troubleshootNumber: contains } } },
            { warrantyClaim: { is: { serialNumber: contains } } },
          ],
        }
      }),
      // One not finalized yet still needs someone, so it stays in a list however old it is.
      since ? { OR: [{ createdAt: { gte: since } }, { status: { in: [...OPEN_STATUSES] } }] } : {},
    ],
    ...isWarrantyInvoice,
    ...(status && { status }),
    isDeleted: false,
  }
  const { data, total } = await paginate(
    page,
    (args) => db.invoice.findMany({ where, include: summaryInclude, orderBy: { id: "desc" }, ...args }),
    () => db.invoice.count({ where }),
  )
  return { data: data.map(asWarrantyInvoice), total }
}

/** List rows of just these warranty invoices, e.g. the ones a live `warrantyInvoice` event named (other invoices are left out). */
export async function listWarrantyInvoicesByIds(ids: number[]) {
  const rows = await db.invoice.findMany({ where: { id: { in: ids }, ...isWarrantyInvoice, isDeleted: false }, include: summaryInclude, orderBy: { id: "desc" } })
  return rows.map(asWarrantyInvoice)
}

export async function getWarrantyInvoice(id: number) {
  const invoice = await db.invoice.findUnique({ where: { id }, include: detailInclude })
  if (!invoice || invoice.isDeleted || !invoice.warrantyClaim) throw new NotFoundError("Warranty invoice", String(id))
  const { productId, oldInvoiceId, oldInvoice, ...claim } = invoice.warrantyClaim
  return {
    ...asWarrantyInvoice(withLatestDeliveryNote(invoice)),
    warrantyClaim: {
      ...claim,
      faultyWarrantyEndsAt: await faultyWarrantyEnd(db, { productId, oldInvoiceId }),
      oldInvoiceFinalizedAt: oldInvoice?.finalizedAt ?? null,
    },
  }
}

/**
 * A draft invoice for a claim confirmed for replacement, emailed or not (D28), without one (409 TROUBLESHOOT_STATUS, WARRANTY_INVOICE_EXISTS). The customer is
 * the claim's (a non-GP claim has none: required); the fee is the claim's unless sent. Refused (409) when a product
 * hasn't enough available; finalizing checks again.
 */
export async function createWarrantyInvoice(
  { troubleshootId, customerId, fee, addVat, lines, dueDate, faultyUnitReceived, letterReceived, ...data }: CreateWarrantyInvoiceBody,
  actor: Actor,
  granted: readonly PermissionKey[],
  requestKey?: string,
) {
  const settings = await getSettings()
  const { id } = await db.$transaction(async (tx) => {
    const made = await documentMadeWith(tx, "Invoice", requestKey)
    if (made) return { id: made }
    const claim = await lockClaim(tx, troubleshootId)
    if (!allows("createInvoice", claim.status)) throw new TroubleshootStatusError(claim.troubleshootNumber, claim.status, "invoiced")
    assertFeeAllowed(changesFee(fee, claim.fee, addVat, true), granted)
    const existing = await liveInvoiceOf(tx, troubleshootId)
    if (existing) throw new WarrantyInvoiceExistsError(claim.troubleshootNumber, existing.invoiceNumber ?? existing.draftNumber)
    const billed = await customerFor(claim, customerId)

    const day = today(settings.timezone)
    const built = await buildLines(tx, lines, claim, settings.vatRate, day)
    const charge = fee === undefined ? claim.fee : fee
    const pricing = feePricing(built, charge, addVat, settings.vatRate)
    const invoice = await tx.invoice.create({
      data: {
        ...data,
        draftNumber: await nextDocumentNumber(tx, "IN", actor.branchId, { draft: true }),
        requestKey,
        type: "warranty",
        warrantyClaimId: troubleshootId,
        customerId: billed,
        salesManagerId: actor.id, // as a repair invoice (D22): who makes it
        dueDate: dueDate ?? day,
        // The faulty unit, as a warranty quotation recorded it, so the printed invoice shows what was replaced.
        oldInvoiceId: claim.oldInvoiceId,
        oldInvoiceNumber: claim.oldInvoiceNumber,
        oldSerialItemId: claim.serialItemId,
        oldSerialNumber: claim.serialItemId === null ? null : claim.serialNumber,
        productModel: claim.model,
        ...pricing,
        branchId: actor.branchId,
        createdBy: actor.id,
      },
    })
    await tx.invoiceItem.createMany({ data: built.map((line) => ({ ...line, invoiceId: invoice.id, createdBy: actor.id })) })
    await tx.troubleshoot.update({ where: { id: troubleshootId }, data: { faultyUnitReceived, letterReceived, modifiedBy: actor.id, modifiedAt: new Date() } })
    await recordClaim(tx, claim, "invoiceCreated", claim.status, actor, invoice.draftNumber)
    return invoice
  })
  return getWarrantyInvoice(id)
}

/**
 * Drafts only. Sending `lines` replaces every line (units scanned beyond the new lines are taken off); sending `fee` or
 * `addVat` prices the fee again with the current VAT rate.
 */
export async function updateWarrantyInvoice(
  id: number,
  { lines, fee, addVat, customerId, faultyUnitReceived, letterReceived, ...data }: UpdateWarrantyInvoiceBody,
  actor: Actor,
  granted: readonly PermissionKey[],
) {
  const settings = await getSettings()
  await db.$transaction(async (tx) => {
    const { claim, invoice } = await lockInvoice(tx, id)
    assertStatus(invoice, "edit", "edited (undo its confirmation first)")
    // A fee priced with a 0 rate had no VAT added; without a fee, VAT would be added to one added now.
    const hadVat = !invoice.serviceTaxRate?.isZero()
    assertFeeAllowed(changesFee(fee, invoice.serviceCharge, addVat, hadVat), granted)
    assertPayment("warranty", data.paymentMethod === undefined ? invoice.paymentMethod : data.paymentMethod, data.paymentDetails === undefined ? invoice.paymentDetails : data.paymentDetails)
    const billed = customerId === undefined ? {} : { customerId: await customerFor(claim, customerId) }

    const modified = { modifiedBy: actor.id, modifiedAt: new Date() }
    let pricing = {}
    if (lines !== undefined || fee !== undefined || addVat !== undefined) {
      let built: Parameters<typeof warrantyInvoiceTotals>[0]
      if (lines === undefined) built = await currentLines(tx, id)
      else {
        const replaced = await buildLines(tx, lines, claim, settings.vatRate, today(settings.timezone), await trackingTypesOnDraft(tx, id))
        await tx.invoiceItem.updateMany({ where: { invoiceId: id, isDeleted: false }, data: { isDeleted: true, ...modified } })
        await tx.invoiceItem.createMany({ data: replaced.map((line) => ({ ...line, invoiceId: id, createdBy: actor.id })) })
        await releasePicksBeyondLines(tx, id, replaced, actor)
        built = replaced
      }
      const vat = addVat ?? hadVat
      pricing = feePricing(built, fee === undefined ? invoice.serviceCharge : fee, vat, settings.vatRate)
    }
    await tx.invoice.update({ where: { id }, data: { ...data, ...billed, ...pricing, ...modified } })
    if (faultyUnitReceived !== undefined || letterReceived !== undefined) {
      await tx.troubleshoot.update({ where: { id: claim.id }, data: { faultyUnitReceived, letterReceived, ...modified } })
    }
  })
  return getWarrantyInvoice(id)
}

/** A draft with a fee: its payment or credit confirmed, when its payment method fits. A 0.00 one has nothing to confirm. */
export async function confirmWarrantyInvoice(id: number, kind: "payment" | "credit", actor: Actor) {
  await db.$transaction(async (tx) => {
    const { claim, invoice } = await lockInvoice(tx, id)
    assertStatus(invoice, "confirm", `${kind} confirmed`)
    if (invoice.grandTotal.isZero()) throw new ConfirmationMismatchError("It is 0.00, so there's nothing to pay: finalize it")
    if (invoice.paymentMethod === null) throw new ConfirmationMismatchError("Choose how the fee is paid first (Edit)")
    const problem = confirmationProblem(kind, invoice.paymentMethod)
    if (problem) throw new ConfirmationMismatchError(problem)

    const now = new Date()
    await tx.invoice.update({
      where: { id },
      data: { status: `${kind}Confirmed`, confirmedBy: actor.id, confirmedAt: now, modifiedBy: actor.id, modifiedAt: now },
    })
    await recordClaim(tx, claim, `${kind}Confirmed`, claim.status, actor, invoice.draftNumber)
  })
  return getWarrantyInvoice(id)
}

/** A confirmed invoice back to draft, so it can be edited. */
export async function undoWarrantyInvoiceConfirmation(id: number, actor: Actor) {
  await db.$transaction(async (tx) => {
    const { claim, invoice } = await lockInvoice(tx, id)
    assertStatus(invoice, "undoConfirmation", "undone")
    await tx.invoice.update({
      where: { id },
      data: { status: "draft", confirmedBy: null, confirmedAt: null, modifiedBy: actor.id, modifiedAt: new Date() },
    })
    await recordClaim(tx, claim, "confirmationUndone", claim.status, actor, invoice.draftNumber)
  })
  return getWarrantyInvoice(id)
}

/**
 * Gives the invoice its number, sells its scanned units on it and commits their stock (409 SERIALS_MISSING,
 * INSUFFICIENT_STOCK / NOT_ENOUGH_STOCK), starts each line's warranty as its choice says (409 WARRANTY_CHOICE when the
 * rest of the faulty unit's warranty has run out meanwhile), and makes its delivery note. The claim becomes invoiced.
 */
export async function finalizeWarrantyInvoice(id: number, actor: Actor) {
  const settings = await getSettings()
  await db.$transaction(async (tx) => {
    const { claim, invoice } = await lockInvoice(tx, id)
    if (!canFinalize(invoice.status, invoice.grandTotal)) {
      const words = invoice.grandTotal.isZero() ? "finalized" : "finalized before its payment or credit is confirmed"
      throw new WarrantyInvoiceStatusError(invoice.invoiceNumber ?? invoice.draftNumber, invoice.status, words)
    }
    if (!allows("createInvoice", claim.status)) throw new TroubleshootStatusError(claim.troubleshootNumber, claim.status, "invoiced")

    const items = await tx.invoiceItem.findMany({
      where: { invoiceId: id, isDeleted: false },
      select: { id: true, productId: true, quantity: true, warrantyMonths: true, warrantyChoice: true, trackingType: true, product: { select: { sku: true } } },
    })
    const day = today(settings.timezone)
    const faultyEndsAt = await faultyWarrantyEnd(tx, claim)
    if (items.some((item) => item.warrantyChoice === "rest") && (faultyEndsAt === null || faultyEndsAt < day)) {
      throw new WarrantyChoiceError(
        "The rest of the faulty unit's warranty has run out: pick another warranty for the replacement (undo the confirmation first, then Edit)",
      )
    }

    // In the invoice's branch, so the number matches the document whoever finalizes it.
    const invoiceNumber = await nextDocumentNumber(tx, "IN", invoice.branchId)
    await finalizeStock(tx, id, invoiceNumber, items, actor)
    for (const item of items) {
      await tx.invoiceItem.update({ where: { id: item.id }, data: { warrantyEndsAt: warrantyEnd({ warrantyChoice: item.warrantyChoice!, warrantyMonths: item.warrantyMonths }, faultyEndsAt, day) } })
    }
    const now = new Date()
    await tx.invoice.update({
      where: { id },
      data: { status: "finalized", invoiceNumber, finalizedBy: actor.id, finalizedAt: now, modifiedBy: actor.id, modifiedAt: now },
    })
    await createDeliveryNote(tx, id, actor)
    await recordClaim(tx, claim, "invoiced", "invoiced", actor, invoiceNumber)
  })
  return getWarrantyInvoice(id)
}

/**
 * Cancels a draft or confirmed invoice (→ cancelled; its scanned units are released) or a finalized one (→
 * cancelledAfterFinalized: Reverse issue), with a reason kept in the claim's history. A finalized one's stock and units
 * come back as a sales invoice's do (cancelStock), its delivery note is cancelled, the faulty unit is no longer
 * replaced, and the claim goes back to waiting for its invoice (emailSent, or replacementConfirmed if it was never
 * emailed: D28), so it can be invoiced again or cancelled. Reverse issue is a guard (WARRANTY_INVOICES.REVERSE_ISSUE, D27).
 */
export async function cancelWarrantyInvoice(id: number, reason: string, actor: Actor, granted: readonly PermissionKey[]) {
  await db.$transaction(async (tx) => {
    const { claim, invoice } = await lockInvoice(tx, id)
    assertStatus(invoice, "cancel", "cancelled")
    const wasFinalized = invoice.status === "finalized"
    if (wasFinalized && !granted.includes("WARRANTY_INVOICES.REVERSE_ISSUE")) {
      throw new ForbiddenError(
        "WARRANTY_INVOICES.REVERSE_ISSUE",
        "You may not reverse the issue of a replacement (cancel a finalized warranty invoice): ask someone who may",
      )
    }

    const items = await tx.invoiceItem.findMany({ where: { invoiceId: id, isDeleted: false }, select: { productId: true, quantity: true } })
    const deliveryNote = await tx.deliveryNote.findFirst({ where: { invoiceId: id }, orderBy: { id: "desc" }, select: { status: true, warehouseId: true } })
    await cancelStock(tx, id, { status: invoice.status, invoiceNumber: invoice.invoiceNumber, items, deliveryNote }, actor)
    if (claim.status === "issued") await markFaultyUnit(tx, claim, "sold", id, `Replacement on ${invoice.invoiceNumber} reversed`, actor)

    const now = new Date()
    await tx.invoice.update({
      where: { id },
      data: { status: wasFinalized ? "cancelledAfterFinalized" : "cancelled", cancelledBy: actor.id, cancelledAt: now, modifiedBy: actor.id, modifiedAt: now },
    })
    await recordClaim(tx, claim, "invoiceCancelled", wasFinalized ? awaitingInvoice(claim.emailSentAt) : claim.status, actor, reason)
  })
  return getWarrantyInvoice(id)
}

/** A replacement unit scanned on the draft (invoices.service.serials.ts, through this invoice's own route and key). */
export const scanWarrantyInvoiceSerial = (id: number, body: ScanSerialBody, actor: Actor) => scanSerial(id, body, actor, true)

/** A wrong scan taken off the draft. */
export const releaseWarrantyInvoiceSerial = (id: number, serialItemId: number, actor: Actor) => releaseSerial(id, serialItemId, actor, true)

// ─── Its delivery note (modules/sales/delivery-notes) ───

/**
 * Locks the claim of a warranty invoice, if it is one, and returns its id (null for any other invoice). Issuing a
 * delivery note calls this before it locks the invoice, so the claim is locked first, as everywhere here.
 */
export async function lockClaimOfInvoice(tx: Tx, invoiceId: number) {
  const invoice = await tx.invoice.findUnique({ where: { id: invoiceId }, select: { warrantyClaimId: true } })
  if (!invoice?.warrantyClaimId) return null
  await tx.$executeRaw`SELECT 1 FROM "Troubleshoot" WHERE id = ${invoice.warrantyClaimId} FOR UPDATE`
  return invoice.warrantyClaimId
}

/** The warranty invoice's delivery note was issued: the replacement left, so the claim is issued and the faulty unit replaced. */
export async function issueWarrantyClaim(tx: Tx, claimId: number, invoiceId: number, deliveryNoteNumber: string, actor: Actor) {
  const claim = await tx.troubleshoot.findUniqueOrThrow({ where: { id: claimId }, select: claimRow })
  if (claim.status !== "invoiced") throw new TroubleshootStatusError(claim.troubleshootNumber, claim.status, "issued")
  await markFaultyUnit(tx, claim, "replaced", invoiceId, `Replaced under ${claim.troubleshootNumber}, by ${deliveryNoteNumber}`, actor)
  await recordClaim(tx, claim, "issued", "issued", actor, deliveryNoteNumber)
}

// ─── Helpers ───

/** A list row as the API shows it: a warranty invoice always has its claim. */
function asWarrantyInvoice<T extends { warrantyClaimId: number | null; warrantyClaim: object | null }>(invoice: T) {
  return { ...invoice, warrantyClaimId: invoice.warrantyClaimId!, warrantyClaim: invoice.warrantyClaim! }
}

/** The API shows an invoice's latest delivery note (a sales invoice may have a cancelled one before it). */
function withLatestDeliveryNote<T extends { deliveryNotes: unknown[] }>({ deliveryNotes, ...invoice }: T) {
  const deliveryNote: T["deliveryNotes"][number] | null = deliveryNotes[0] ?? null
  return { ...invoice, deliveryNote }
}

/** The claim's invoice that isn't cancelled, or null. */
function liveInvoiceOf(tx: Tx, troubleshootId: number) {
  return tx.invoice.findFirst({ where: { warrantyClaimId: troubleshootId, status: { in: [...LIVE_STATUSES] } }, select: { draftNumber: true, invoiceNumber: true } })
}

/** 409 WARRANTY_INVOICE_STATUS unless the invoice is in a status the action is allowed from (ALLOWED_FROM). */
/** 403 when the change alters the fee and the user may not (WARRANTY_INVOICES.CHANGE_FEE). */
function assertFeeAllowed(changing: boolean, granted: readonly PermissionKey[]) {
  if (changing && !granted.includes("WARRANTY_INVOICES.CHANGE_FEE")) {
    throw new ForbiddenError("WARRANTY_INVOICES.CHANGE_FEE", "You may not change the fee or its VAT: the invoice keeps the troubleshoot's fee. Ask someone who may")
  }
}

function assertStatus(invoice: { status: InvoiceStatus; draftNumber: string; invoiceNumber: string | null }, action: keyof typeof ALLOWED_FROM, words: string) {
  if (!(ALLOWED_FROM[action] as readonly InvoiceStatus[]).includes(invoice.status)) {
    throw new WarrantyInvoiceStatusError(invoice.invoiceNumber ?? invoice.draftNumber, invoice.status, words)
  }
}

/**
 * Who gets the replacement: a GP claim's customer (the unit was sold to them; another is refused), or for a non-GP
 * claim the customer picked (required).
 */
async function customerFor(claim: Claim, customerId: string | undefined) {
  if (claim.customerId !== null) {
    if (customerId !== undefined && customerId !== claim.customerId) {
      throw new BadRequestError("A GP claim's replacement goes to the claim's customer", { fields: { customerId: "The claim's customer" } })
    }
    return claim.customerId
  }
  if (customerId === undefined) {
    throw new BadRequestError("Pick the customer: a non-GP claim's customer has no customer record yet", { fields: { customerId: "Required" } })
  }
  await assertActiveCustomer(customerId)
  return customerId
}
