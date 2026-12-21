import { Prisma, type TroubleshootStatus } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { NotFoundError } from "#http/errors.js"
import type { Actor } from "#security/auth.plugin.js"
import { moveUnitIfStill } from "#modules/warehouse/serial-items/serial-items.service.units.js"

// The warranty claim behind a warranty invoice: locked before its invoice (claim, invoice, then products and units),
// and every step written to its history.

export type Tx = Prisma.TransactionClient

export const claimRow = {
  id: true,
  troubleshootNumber: true,
  status: true,
  emailSentAt: true,
  isNonGp: true,
  customerId: true,
  fee: true,
  productId: true,
  oldInvoiceId: true,
  oldInvoiceNumber: true,
  serialItemId: true,
  serialNumber: true,
  model: true,
} satisfies Prisma.TroubleshootSelect

export type Claim = Prisma.TroubleshootGetPayload<{ select: typeof claimRow }>

/** Locks the claim and returns it. */
export async function lockClaim(tx: Tx, id: number): Promise<Claim> {
  await tx.$executeRaw`SELECT 1 FROM "Troubleshoot" WHERE id = ${id} FOR UPDATE`
  const claim = await tx.troubleshoot.findUnique({ where: { id }, select: { ...claimRow, isDeleted: true } })
  if (!claim || claim.isDeleted) throw new NotFoundError("Troubleshoot", String(id))
  return claim
}

/** Locks the invoice's claim, then the invoice, and returns both. 404 for an invoice that isn't a warranty claim's. */
export async function lockInvoice(tx: Tx, id: number) {
  const found = await tx.invoice.findUnique({ where: { id }, select: { warrantyClaimId: true, isDeleted: true } })
  if (!found || found.isDeleted || found.warrantyClaimId === null) throw new NotFoundError("Warranty invoice", String(id))
  const claim = await lockClaim(tx, found.warrantyClaimId)
  await tx.$executeRaw`SELECT 1 FROM "Invoice" WHERE id = ${id} FOR UPDATE`
  const invoice = await tx.invoice.findUniqueOrThrow({
    where: { id },
    select: {
      status: true,
      draftNumber: true,
      invoiceNumber: true,
      branchId: true,
      serviceCharge: true,
      serviceTaxRate: true,
      grandTotal: true,
      paymentMethod: true,
      paymentDetails: true,
    },
  })
  return { claim, invoice }
}

/**
 * When the faulty unit's warranty ends: the latest end of its product's lines on the invoice it was sold on (a
 * replacement unit's is its warranty invoice). Null when the claim has no GP sale or no product, or the line had none.
 */
export async function faultyWarrantyEnd(reader: Tx | typeof db, claim: { productId: string | null; oldInvoiceId: number | null }) {
  if (claim.productId === null || claim.oldInvoiceId === null) return null
  const line = await reader.invoiceItem.findFirst({
    where: { invoiceId: claim.oldInvoiceId, productId: claim.productId, isDeleted: false, warrantyEndsAt: { not: null } },
    orderBy: { warrantyEndsAt: "desc" },
    select: { warrantyEndsAt: true },
  })
  return line?.warrantyEndsAt ?? null
}

/**
 * The faulty unit, when the system knows it: replaced once its claim is issued, sold again when that is reversed, each
 * with a movement on the warranty invoice. Left alone when it isn't in the status expected (e.g. imported as it was).
 */
export async function markFaultyUnit(tx: Tx, claim: Claim, to: "replaced" | "sold", invoiceId: number, remarks: string, actor: Actor) {
  if (claim.serialItemId === null) return
  const from = to === "replaced" ? "sold" : "replaced"
  await moveUnitIfStill(tx, claim.serialItemId, { from, to, invoiceId, remarks }, actor)
}

/**
 * Moves the claim to its new status (the same one when the step doesn't change it, which still tells open pages
 * through its live event) and writes the step to its history.
 */
export async function recordClaim(
  tx: Tx,
  claim: { id: number; status: TroubleshootStatus },
  action: "invoiceCreated" | "paymentConfirmed" | "creditConfirmed" | "confirmationUndone" | "invoiced" | "issued" | "invoiceCancelled",
  to: TroubleshootStatus,
  actor: Actor,
  detail: string | null,
) {
  await tx.troubleshoot.update({ where: { id: claim.id }, data: { status: to, modifiedBy: actor.id, modifiedAt: new Date() } })
  await tx.troubleshootEvent.create({ data: { troubleshootId: claim.id, action, fromStatus: claim.status, toStatus: to, detail, createdBy: actor.id } })
}
