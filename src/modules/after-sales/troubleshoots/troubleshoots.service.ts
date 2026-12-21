import type { Prisma, TroubleshootStatus } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { BadRequestError, ForbiddenError, NotFoundError } from "#http/errors.js"
import { paginate, searchWords } from "#http/pagination.js"
import type { Actor } from "#security/auth.plugin.js"
import type { PermissionKey } from "#security/permissions.js"
import { nextDocumentNumber } from "#modules/system/numbers/numbers.service.js"
import { assertReferencesFit, referenceNumbers } from "#modules/sales/quotations/quotations.service.references.js"
import { findUnitId } from "#modules/after-sales/repair-received-notes/repair-received-notes.service.js"
import { getSettings } from "#modules/admin/settings/settings.service.js"
import { faultyWarrantyEnd } from "#modules/after-sales/warranty-invoices/warranty-invoices.service.claims.js"
import {
  attachmentName,
  ccList,
  defaultBody,
  defaultSubject,
  emailConfigured,
  fromAddress,
  sendReplacementEmail,
} from "./troubleshoots.email.js"
import { ClaimInvoicedError, TroubleshootStatusError, UnitAlreadyClaimedError, UnitReplacedError } from "./troubleshoots.errors.js"
import { allows, customerProblems, OPEN_STATUSES, statusAfterEmail } from "./troubleshoots.rules.js"
import {
  batteryCellVoltages,
  type CreateTroubleshootBody,
  type ListTroubleshootsQuery,
  type SendEmailBody,
  type UpdateTroubleshootBody,
} from "./troubleshoots.schema.js"
import { documentMadeWith } from "#http/requestKey.js"

// Troubleshoots (docs/plans/after-sales.md §3.2, step 7): a warranty claim for a faulty inverter, the old
// Troubleshooting (TRSF). Saved in progress; Confirm Replacement (the manufacturer approved) makes it
// replacementConfirmed; sending the customer the replacement email (D23, optional and once, D28) emailSent; its warranty
// invoice (modules/after-sales/warranty-invoices, D5) makes it invoiced when finalized and issued when its delivery note is. Cancel, with a
// reason, any time before it is invoiced, once it has no warranty invoice that isn't cancelled. A GP unit's serial that the system knows links its unit, which must
// have been sold to the customer on the linked invoice. Every step is written to its history. Locks: the troubleshoot,
// then units.

const person = { select: { id: true, name: true } } as const
const customerSummary = { select: { id: true, code: true, name: true } } as const

const summaryInclude = { customer: customerSummary, creator: person } satisfies Prisma.TroubleshootInclude

const detailInclude = {
  customer: { select: { ...customerSummary.select, phones: true, email: true } },
  product: { select: { sku: true, title: true } },
  oldInvoice: { select: { finalizedAt: true } },
  creator: person,
  confirmer: person,
  emailSender: person,
  canceller: person,
  invoices: {
    where: { isDeleted: false },
    orderBy: { id: "desc" },
    select: { id: true, draftNumber: true, invoiceNumber: true, status: true, grandTotal: true },
  },
  events: {
    where: { isDeleted: false },
    orderBy: { id: "asc" },
    select: { id: true, action: true, fromStatus: true, toStatus: true, detail: true, creator: person, createdAt: true },
  },
} satisfies Prisma.TroubleshootInclude

export function listTroubleshoots({ q, since, status, ...page }: ListTroubleshootsQuery) {
  const where: Prisma.TroubleshootWhereInput = {
    AND: [
      ...searchWords(q).map((word) => {
        const contains = { contains: word, mode: "insensitive" as const }
        return {
          OR: [
            { troubleshootNumber: contains },
            { customerName: contains },
            { customer: { OR: [{ code: contains }, { name: contains }] } },
            { installerName: contains },
            { serialNumber: contains },
            { model: contains },
            { manufacturerReference: contains },
          ],
        }
      }),
      since ? { OR: [{ createdAt: { gte: since } }, { status: { in: OPEN_STATUSES } }] } : {},
    ],
    ...(status && { status }),
    isDeleted: false,
  }
  return paginate(
    page,
    (args) => db.troubleshoot.findMany({ where, include: summaryInclude, orderBy: { id: "desc" }, ...args }),
    () => db.troubleshoot.count({ where }),
  )
}

/** List rows of just these troubleshoots, e.g. the ones a live `troubleshoot` event named. */
export function listTroubleshootsByIds(ids: number[]) {
  return db.troubleshoot.findMany({ where: { id: { in: ids }, isDeleted: false }, include: summaryInclude, orderBy: { id: "desc" } })
}

export async function getTroubleshoot(id: number) {
  const troubleshoot = await db.troubleshoot.findUnique({ where: { id }, include: detailInclude })
  if (!troubleshoot || troubleshoot.isDeleted) throw new NotFoundError("Troubleshoot", String(id))
  const { oldInvoice, ...rest } = troubleshoot
  return {
    ...rest,
    batteryCellVoltages: batteryCellVoltages.parse(troubleshoot.batteryCellVoltages),
    // What its warranty invoice's "rest of the warranty" choice is measured against (D24), worked out as finalize does.
    faultyWarrantyEndsAt: await faultyWarrantyEnd(db, troubleshoot),
    oldInvoiceFinalizedAt: oldInvoice?.finalizedAt ?? null,
  }
}

/** Saved in progress. */
export async function createTroubleshoot({ reportedAt, serialNumber, productId, model, ...data }: CreateTroubleshootBody, actor: Actor, requestKey?: string) {
  const { id } = await db.$transaction(async (tx) => {
    const made = await documentMadeWith(tx, "Troubleshoot", requestKey)
    if (made) return { id: made }
    const unit = await faultyUnit(tx, { ...data, serialNumber, productId, model }, null)
    const troubleshoot = await tx.troubleshoot.create({
      data: {
        ...data,
        ...unit,
        ...(await referenceNumbers({ oldInvoiceId: data.oldInvoiceId }, tx)),
        troubleshootNumber: await nextDocumentNumber(tx, "TS", actor.branchId),
        requestKey,
        reportedAt: reportedTime(reportedAt),
        branchId: actor.branchId,
        createdBy: actor.id,
      },
    })
    await recordEvent(tx, { troubleshootId: troubleshoot.id, action: "created", fromStatus: null, toStatus: "inProgress" }, actor)
    return troubleshoot
  })
  return getTroubleshoot(id)
}

/**
 * Until the customer is emailed, and not while it has a warranty invoice that isn't cancelled. The customer rules are checked against the troubleshoot as it will be, and the faulty
 * unit again whenever it or its owner changes.
 */
export async function updateTroubleshoot(id: number, { reportedAt, serialNumber, productId, model, ...data }: UpdateTroubleshootBody, actor: Actor) {
  await db.$transaction(async (tx) => {
    const before = await lockTroubleshoot(tx, id)
    if (!allows("edit", before.status)) throw new TroubleshootStatusError(before.troubleshootNumber, before.status, "edited")
    await assertNoLiveInvoice(tx, before, "cancel the invoice first")
    const merged = {
      isNonGp: data.isNonGp ?? before.isNonGp,
      customerId: data.customerId !== undefined ? data.customerId : before.customerId,
      customerName: data.customerName !== undefined ? data.customerName : before.customerName,
      customerPhone: data.customerPhone !== undefined ? data.customerPhone : before.customerPhone,
      customerEmail: data.customerEmail !== undefined ? data.customerEmail : before.customerEmail,
      oldInvoiceId: data.oldInvoiceId !== undefined ? data.oldInvoiceId : before.oldInvoiceId,
      serialNumber: serialNumber !== undefined ? serialNumber : before.serialNumber,
      productId: productId !== undefined ? productId : before.productId,
      // A typed model is kept only while no product is picked (a product's title is copied into it).
      model: model !== undefined ? model : before.productId === null ? before.model : null,
    }
    const problems = customerProblems(merged)
    if (Object.keys(problems).length > 0) throw new BadRequestError(Object.values(problems).join(". "), problems)
    const unitChanged = [data.isNonGp, data.customerId, data.oldInvoiceId, serialNumber, productId, model].some((value) => value !== undefined)
    const unit = unitChanged ? await faultyUnit(tx, merged, id) : {}

    await tx.troubleshoot.update({
      where: { id },
      data: {
        ...data,
        ...unit,
        ...(await referenceNumbers({ oldInvoiceId: data.oldInvoiceId }, tx)),
        ...(reportedAt && { reportedAt: reportedTime(reportedAt) }),
        modifiedBy: actor.id,
        modifiedAt: new Date(),
      },
    })
  })
  return getTroubleshoot(id)
}

/** Confirm Replacement: the manufacturer approved a replacement, with its reference when it gave one. */
export async function confirmReplacement(id: number, manufacturerReference: string | null, actor: Actor) {
  await db.$transaction(async (tx) => {
    const troubleshoot = await lockTroubleshoot(tx, id)
    if (!allows("confirmReplacement", troubleshoot.status)) {
      throw new TroubleshootStatusError(troubleshoot.troubleshootNumber, troubleshoot.status, "confirmed for replacement")
    }
    const now = new Date()
    await tx.troubleshoot.update({
      where: { id },
      data: {
        status: "replacementConfirmed",
        ...(manufacturerReference !== null && { manufacturerReference }),
        confirmedBy: actor.id,
        confirmedAt: now,
        modifiedBy: actor.id,
        modifiedAt: now,
      },
    })
    await recordEvent(tx, { troubleshootId: id, action: "replacementConfirmed", fromStatus: troubleshoot.status, toStatus: "replacementConfirmed" }, actor)
  })
  return getTroubleshoot(id)
}

/**
 * The replacement email as it would be sent now: to the customer (a GP customer's address, or the typed one), copied to
 * the settings' after-sales list and a GP unit's sales manager; the last subject and body sent, else the template's.
 */
export async function getEmailDraft(id: number) {
  const troubleshoot = await db.troubleshoot.findUnique({
    where: { id },
    select: {
      isDeleted: true,
      troubleshootNumber: true,
      status: true,
      isNonGp: true,
      serialNumber: true,
      customerEmail: true,
      customer: { select: { email: true } },
      oldInvoice: { select: { salesManager: { select: { email: true, isDeleted: true } } } },
      emailSubject: true,
      emailBody: true,
    },
  })
  if (!troubleshoot || troubleshoot.isDeleted) throw new NotFoundError("Troubleshoot", String(id))
  if (!allows("sendEmail", troubleshoot.status)) throw new TroubleshootStatusError(troubleshoot.troubleshootNumber, troubleshoot.status, "emailed")
  const salesManager = troubleshoot.oldInvoice?.salesManager
  return {
    from: fromAddress(),
    to: (troubleshoot.isNonGp ? troubleshoot.customerEmail : troubleshoot.customer?.email) ?? null,
    cc: ccList((await getSettings()).afterSalesEmailCc, [salesManager && !salesManager.isDeleted ? salesManager.email : null]),
    subject: troubleshoot.emailSubject ?? defaultSubject(troubleshoot.serialNumber),
    body: troubleshoot.emailBody ?? defaultBody(troubleshoot.isNonGp),
    attachmentName,
    configured: emailConfigured(),
  }
}

/**
 * Sends the replacement email (D23) as the user last changed it; a claim waiting for its invoice becomes emailSent
 * (statusAfterEmail). The email goes inside the transaction, so a failed send saves nothing (502 EMAIL_NOT_SENT; 503
 * EMAIL_NOT_SET_UP without SMTP). Sent once; again only with TROUBLESHOOTS.RESEND_EMAIL (D28). The last one is kept on
 * the troubleshoot, each one in its history.
 */
export async function sendEmail(id: number, { to, cc, subject, body }: SendEmailBody, actor: Actor, granted: readonly PermissionKey[]) {
  await db.$transaction(
    async (tx) => {
      const troubleshoot = await lockTroubleshoot(tx, id)
      if (!allows("sendEmail", troubleshoot.status)) throw new TroubleshootStatusError(troubleshoot.troubleshootNumber, troubleshoot.status, "emailed")
      if (troubleshoot.emailSentAt !== null && !granted.includes("TROUBLESHOOTS.RESEND_EMAIL")) {
        throw new ForbiddenError("TROUBLESHOOTS.RESEND_EMAIL", "The replacement email was already sent: sending it again needs someone who may resend it")
      }
      const status = statusAfterEmail(troubleshoot.status)
      await sendReplacementEmail({ isNonGp: troubleshoot.isNonGp, to, cc, subject, body })
      const now = new Date()
      await tx.troubleshoot.update({
        where: { id },
        data: {
          status,
          emailSentBy: actor.id,
          emailSentAt: now,
          emailTo: to,
          emailCc: cc,
          emailSubject: subject,
          emailBody: body,
          modifiedBy: actor.id,
          modifiedAt: now,
        },
      })
      await recordEvent(tx, { troubleshootId: id, action: "emailSent", fromStatus: troubleshoot.status, toStatus: status, detail: to }, actor)
    },
    // The mail server's timeouts (troubleshoots.email.ts) fit in this.
    { timeout: 45_000 },
  )
  return getTroubleshoot(id)
}

/** Sets the fee the customer pays for the claim, without VAT (D6), or removes it (null). */
export async function setFee(id: number, fee: Prisma.Decimal | null, actor: Actor) {
  await db.$transaction(async (tx) => {
    const troubleshoot = await lockTroubleshoot(tx, id)
    if (!allows("setFee", troubleshoot.status)) throw new TroubleshootStatusError(troubleshoot.troubleshootNumber, troubleshoot.status, "given a fee")
    await assertNoLiveInvoice(tx, troubleshoot, "change the fee on the invoice")
    if (fee === null ? troubleshoot.fee === null : troubleshoot.fee?.equals(fee)) return
    await tx.troubleshoot.update({ where: { id }, data: { fee, modifiedBy: actor.id, modifiedAt: new Date() } })
    const detail = fee === null ? "No fee" : fee.toFixed(2)
    await recordEvent(tx, { troubleshootId: id, action: "feeSet", fromStatus: troubleshoot.status, toStatus: troubleshoot.status, detail }, actor)
  })
  return getTroubleshoot(id)
}

/** Cancels it, with a reason, any time before the replacement is issued. */
export async function cancelTroubleshoot(id: number, reason: string, actor: Actor) {
  await db.$transaction(async (tx) => {
    const troubleshoot = await lockTroubleshoot(tx, id)
    if (!allows("cancel", troubleshoot.status)) throw new TroubleshootStatusError(troubleshoot.troubleshootNumber, troubleshoot.status, "cancelled")
    await assertNoLiveInvoice(tx, troubleshoot, "cancel the invoice first")
    const now = new Date()
    await tx.troubleshoot.update({
      where: { id },
      data: { status: "cancelled", cancelReason: reason, cancelledBy: actor.id, cancelledAt: now, modifiedBy: actor.id, modifiedAt: now },
    })
    await recordEvent(tx, { troubleshootId: id, action: "cancelled", fromStatus: troubleshoot.status, toStatus: "cancelled", detail: reason }, actor)
  })
  return getTroubleshoot(id)
}

/** Soft delete, while nothing has happened to it yet (in progress); later it is cancelled, so its history stays. */
export async function deleteTroubleshoot(id: number, actor: Actor) {
  await db.$transaction(async (tx) => {
    const troubleshoot = await lockTroubleshoot(tx, id)
    if (!allows("delete", troubleshoot.status)) throw new TroubleshootStatusError(troubleshoot.troubleshootNumber, troubleshoot.status, "deleted")
    await tx.troubleshoot.update({ where: { id }, data: { isDeleted: true, modifiedBy: actor.id, modifiedAt: new Date() } })
  })
}

// ─── Helpers ───

type Tx = Prisma.TransactionClient

interface HistoryEvent {
  troubleshootId: number
  action: Prisma.TroubleshootEventCreateManyInput["action"]
  fromStatus: TroubleshootStatus | null
  toStatus: TroubleshootStatus
  detail?: string
}

function recordEvent(tx: Tx, event: HistoryEvent, actor: Actor) {
  return tx.troubleshootEvent.create({ data: { ...event, createdBy: actor.id } })
}

/** 409 CLAIM_INVOICED while the claim has a warranty invoice that isn't cancelled (`next` says what to do instead). */
async function assertNoLiveInvoice(tx: Tx, troubleshoot: { id: number; troubleshootNumber: string }, next: string) {
  const invoice = await tx.invoice.findFirst({
    where: { warrantyClaimId: troubleshoot.id, status: { notIn: ["cancelled", "cancelledAfterFinalized"] } },
    select: { draftNumber: true, invoiceNumber: true },
  })
  if (invoice) throw new ClaimInvoicedError(troubleshoot.troubleshootNumber, invoice.invoiceNumber ?? invoice.draftNumber, next)
}

/** Locks the troubleshoot row and returns it. */
async function lockTroubleshoot(tx: Tx, id: number) {
  await tx.$executeRaw`SELECT 1 FROM "Troubleshoot" WHERE id = ${id} FOR UPDATE`
  const troubleshoot = await tx.troubleshoot.findUnique({ where: { id } })
  if (!troubleshoot || troubleshoot.isDeleted) throw new NotFoundError("Troubleshoot", String(id))
  return troubleshoot
}

// A clock a little ahead on the user's computer isn't a time in the future.
const CLOCK_SLACK_MS = 5 * 60_000

/** When the fault was reported: the time given (not in the future), or now. */
function reportedTime(reportedAt: Date | undefined) {
  const now = new Date()
  if (!reportedAt) return now
  if (reportedAt.getTime() > now.getTime() + CLOCK_SLACK_MS) throw new BadRequestError("A fault can't be reported in the future")
  return reportedAt
}

interface UnitInput {
  isNonGp: boolean
  customerId: string | null
  oldInvoiceId: number | null
  serialNumber: string | null
  productId: string | null
  model: string | null
}

/**
 * The faulty unit's columns. A serial the system knows links its unit, which sets the product (400 if another was
 * picked); it must have been sold to the customer on the linked invoice (a GP unit on a non-GP claim, or one with no
 * invoice linked, is refused: find the purchase), and can't be on another open claim (409). Otherwise the picked
 * product, or the typed model, is the unit's model. `troubleshootId`: the one being edited, null on create.
 */
async function faultyUnit(tx: Tx, input: UnitInput, troubleshootId: number | null) {
  await assertReferencesFit({ buyerId: input.customerId ?? undefined, oldInvoiceId: input.oldInvoiceId, oldSerialItemId: null }, tx)
  const unitId = input.serialNumber === null ? null : await findUnitId(tx, input.serialNumber)
  if (unitId !== null) {
    await tx.$queryRaw`SELECT id FROM "SerialItem" WHERE id = ${unitId} FOR UPDATE`
    const unit = await tx.serialItem.findUniqueOrThrow({
      where: { id: unitId },
      select: { serialNumber: true, productId: true, status: true, invoice: { select: { invoiceNumber: true } } },
    })
    if (unit.status === "replaced") throw new UnitReplacedError(unit.serialNumber)
    if (input.isNonGp && unit.invoice) {
      throw new BadRequestError(`Serial ${unit.serialNumber} was sold by Gunda Power on invoice ${unit.invoice.invoiceNumber}: make it a GP claim, with that invoice's customer`)
    }
    if (!input.isNonGp) {
      if (input.oldInvoiceId === null && unit.invoice) {
        throw new BadRequestError(`Serial ${unit.serialNumber} was sold on invoice ${unit.invoice.invoiceNumber}: find the purchase, so the claim is for that invoice`)
      }
      await assertReferencesFit({ buyerId: input.customerId ?? undefined, oldInvoiceId: input.oldInvoiceId, oldSerialItemId: unitId }, tx)
    }
    if (input.productId !== null && input.productId !== unit.productId) throw new BadRequestError(`Serial ${unit.serialNumber} is another product than the one picked`)
    const claimed = await tx.troubleshoot.findFirst({
      where: { serialItemId: unitId, status: { in: OPEN_STATUSES }, isDeleted: false, ...(troubleshootId !== null && { id: { not: troubleshootId } }) },
      select: { troubleshootNumber: true },
    })
    if (claimed) throw new UnitAlreadyClaimedError(unit.serialNumber, claimed.troubleshootNumber)
    const product = await tx.product.findUniqueOrThrow({ where: { id: unit.productId }, select: { title: true } })
    return { serialItemId: unitId, serialNumber: unit.serialNumber, productId: unit.productId, model: product.title }
  }
  if (input.productId !== null) {
    const product = await tx.product.findUnique({ where: { id: input.productId }, select: { title: true, isDeleted: true } })
    if (!product || product.isDeleted) throw new BadRequestError(`Product ${input.productId} doesn't exist or is deleted`)
    return { serialItemId: null, serialNumber: input.serialNumber, productId: input.productId, model: product.title }
  }
  if (input.model === null) throw new BadRequestError("Pick the product or type the model")
  return { serialItemId: null, serialNumber: input.serialNumber, productId: null, model: input.model }
}
