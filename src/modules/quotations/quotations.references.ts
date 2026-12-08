import type { Prisma } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { BadRequestError } from "#http/errors.js"

// Service and warranty quotations (and their invoices) are about an item sold before: the invoice it was sold on and
// the unit itself. Both are links (oldInvoiceId, oldSerialItemId) with the number copied next to them
// (oldInvoiceNumber, oldSerialNumber), so a document still reads right on its own. Imported old-system quotations have
// the numbers as text and no link, until the old data is imported.

export interface ReferenceIds {
  oldInvoiceId?: number | null
  oldSerialItemId?: number | null
}

/**
 * The numbers for the links that are sent: null for null, the invoice's number (a finalized one) and the unit's serial
 * otherwise (400 when they don't exist). A link that isn't sent (undefined) gives nothing, so its number stays.
 */
export async function referenceNumbers(
  { oldInvoiceId, oldSerialItemId }: ReferenceIds,
  reader: Prisma.TransactionClient | typeof db = db,
): Promise<{ oldInvoiceNumber?: string | null; oldSerialNumber?: string | null }> {
  const numbers: { oldInvoiceNumber?: string | null; oldSerialNumber?: string | null } = {}
  if (oldInvoiceId !== undefined) {
    if (oldInvoiceId === null) numbers.oldInvoiceNumber = null
    else {
      const invoice = await reader.invoice.findUnique({ where: { id: oldInvoiceId }, select: { invoiceNumber: true, status: true, isDeleted: true } })
      if (!invoice || invoice.isDeleted || invoice.status !== "finalized" || !invoice.invoiceNumber) {
        throw new BadRequestError(`Invoice ${oldInvoiceId} doesn't exist or isn't finalized`)
      }
      numbers.oldInvoiceNumber = invoice.invoiceNumber
    }
  }
  if (oldSerialItemId !== undefined) {
    if (oldSerialItemId === null) numbers.oldSerialNumber = null
    else {
      const unit = await reader.serialItem.findUnique({ where: { id: oldSerialItemId }, select: { serialNumber: true, isDeleted: true } })
      if (!unit || unit.isDeleted) throw new BadRequestError(`Serial item ${oldSerialItemId} doesn't exist`)
      numbers.oldSerialNumber = unit.serialNumber
    }
  }
  return numbers
}

export interface DocumentReferences extends Required<ReferenceIds> {
  // Who must have bought it. Left out on a quotation or invoice: its customer is who is billed, which may be someone
  // else than the buyer (an end user claiming warranty on a dealer's sale). A repair received note's customer is the
  // buyer (someone else who brings it in is its requester).
  buyerId?: string
}

/**
 * Refuses links that contradict each other (400), so nobody can save a document about an item that wasn't sold:
 * - the invoice is a finalized one (a cancelled invoice sold nothing: its goods went back in stock), not a repair invoice
 *   (which bills a repair), of the buyer if given;
 * - the unit is sold, on a finalized invoice, on the linked invoice when there is one, to the buyer if given.
 * Called with the values the document will have (on an edit, the saved ones for what isn't sent).
 */
export async function assertReferencesFit(
  { buyerId, oldInvoiceId, oldSerialItemId }: DocumentReferences,
  reader: Prisma.TransactionClient | typeof db = db,
) {
  if (oldInvoiceId !== null) {
    const invoice = await reader.invoice.findUnique({
      where: { id: oldInvoiceId },
      select: { invoiceNumber: true, status: true, isDeleted: true, customerId: true, repairId: true },
    })
    if (!invoice || invoice.isDeleted || invoice.status !== "finalized") {
      throw new BadRequestError(`Invoice ${invoice?.invoiceNumber ?? oldInvoiceId} isn't a finalized invoice: a cancelled or draft invoice sold nothing`)
    }
    if (invoice.repairId !== null) throw new BadRequestError(`Invoice ${invoice.invoiceNumber} is a repair invoice: link the invoice the item was sold on`)
    if (buyerId !== undefined && invoice.customerId !== buyerId) throw new BadRequestError(`Invoice ${invoice.invoiceNumber} was sold to another customer`)
  }
  if (oldSerialItemId !== null) {
    const unit = await reader.serialItem.findUnique({
      where: { id: oldSerialItemId },
      select: { serialNumber: true, status: true, isDeleted: true, invoiceId: true, invoice: { select: { invoiceNumber: true, status: true, customerId: true } } },
    })
    if (!unit || unit.isDeleted) throw new BadRequestError(`Serial item ${oldSerialItemId} doesn't exist`)
    const problem = unitSaleProblem(unit, { buyerId, invoiceId: oldInvoiceId })
    if (problem) throw new BadRequestError(problem)
  }
}

export interface SoldUnit {
  serialNumber: string
  status: string
  invoiceId: number | null
  invoice: { invoiceNumber: string | null; status: string; customerId: string } | null
}

/**
 * Why a unit can't be the item of a document with this invoice (`invoiceId` null: none linked) and buyer (left out:
 * anyone), or null when it can. Also used for a repair received note's items.
 */
export function unitSaleProblem(unit: SoldUnit, { buyerId, invoiceId }: { buyerId?: string; invoiceId: number | null }) {
  const { invoice } = unit
  if (unit.status !== "sold" || !invoice || invoice.status !== "finalized") {
    return `Serial ${unit.serialNumber} isn't sold to any customer: Gunda Power still has it, or its invoice was cancelled`
  }
  if (buyerId !== undefined && invoice.customerId !== buyerId) return `Serial ${unit.serialNumber} was sold to another customer, on invoice ${invoice.invoiceNumber}`
  if (invoiceId !== null && unit.invoiceId !== invoiceId) {
    return `Serial ${unit.serialNumber} was sold on invoice ${invoice.invoiceNumber}, not on the invoice picked`
  }
  return null
}
