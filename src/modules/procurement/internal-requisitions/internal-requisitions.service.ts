import type { InternalRequisitionStatus, Prisma } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { BadRequestError, NotFoundError } from "#http/errors.js"
import { paginate, searchWords } from "#http/pagination.js"
import type { Actor } from "#security/auth.plugin.js"
import { approveOnSave, listApprovals, recordApproval, savedStatus } from "#modules/admin/approvals/approvals.service.js"
import {
  createDraftGoodsReceivedNote,
  getGoodsReceivedNote,
} from "#modules/procurement/goods-received-notes/goods-received-notes.service.js"
import { nextDocumentNumber } from "#modules/system/numbers/numbers.service.js"
import { CANCELLED_PURCHASE_ORDER_STATUSES } from "#modules/procurement/purchase-orders/purchase-orders.service.js"
import {
  InternalRequisitionCancelledError,
  InternalRequisitionNotCancellableError,
  InternalRequisitionNotEditableError,
  InternalRequisitionNotPendingError,
  InternalRequisitionSourceError,
} from "./internal-requisitions.errors.js"
import type {
  CreateInternalRequisitionBody,
  InternalRequisitionItemInput,
  ListInternalRequisitionsQuery,
  UpdateInternalRequisitionBody,
} from "./internal-requisitions.schema.js"
import { documentMadeWith } from "#http/requestKey.js"

// A request to buy products from one supplier, the first step of IR → purchase order → GRN. It doesn't move stock.
// docs/decisions/document-lifecycles.md. Saving starts it as pending, or as approved (an automatic Approval row) when
// Admin → Approvals says internal requisitions don't need approval. A pending IR is approved or rejected
// (modules/admin/approvals keeps every decision); a pending or rejected one can be edited, and editing a rejected one
// submits it again. Its last step makes the next document: a local IR's purchase order (→ poCreated, by the PO
// service), an international IR's draft GRN (→ grnCreated, here). Cancelling never touches the next document: it's
// refused while that document is alive.

const SCREEN = "INTERNAL_REQUISITIONS"

const person = { select: { id: true, name: true } } as const

const summaryInclude = {
  supplier: { select: { id: true, code: true, name: true } },
  creator: person,
} satisfies Prisma.InternalRequisitionInclude

// The detail also carries what the printed IR shows.
const detailInclude = {
  ...summaryInclude,
  supplier: {
    select: {
      id: true,
      code: true,
      name: true,
      vatNumber: true,
      email: true,
      phones: true,
      houseNumber: true,
      street: true,
      city: true,
      district: true,
      province: true,
      country: true,
    },
  },
  purchaseOrder: { select: { id: true, purchaseOrderNumber: true, status: true } },
  goodsReceivedNotes: { where: { isDeleted: false }, select: { id: true, grnNumber: true, status: true } },
  items: {
    where: { isDeleted: false },
    orderBy: { lineNo: "asc" },
    include: { product: { select: { sku: true, title: true, imageUrl: true } } },
  },
  canceller: person,
} satisfies Prisma.InternalRequisitionInclude

const cancelledStatuses: InternalRequisitionStatus[] = ["cancelled", "cancelledAfterApproved", "cancelledAfterFinalized"]

// IRs still under way: waiting for approval or for their next document, or with goods still to arrive (no GRN yet, or
// one still open). `since` keeps them in a list however old they are. A rejected one brings no goods, so it isn't.
const openInternalRequisition: Prisma.InternalRequisitionWhereInput = {
  OR: [
    { status: { in: ["pending", "approved"] } },
    {
      status: { in: ["poCreated", "grnCreated"] },
      goodsReceivedNotes: { none: { status: { in: ["completed", "completedIncomplete", "cancelled"] }, isDeleted: false } },
    },
  ],
}

export function listInternalRequisitions({ q, since, status, supplierId, ...page }: ListInternalRequisitionsQuery) {
  const where: Prisma.InternalRequisitionWhereInput = {
    AND: [
      // Every word must match one of these.
      ...searchWords(q).map((word) => {
        const contains = { contains: word, mode: "insensitive" as const }
        return {
          OR: [
            { internalRequisitionNumber: contains },
            { supplier: { code: contains } },
            { supplier: { name: contains } },
          ],
        }
      }),
      since ? { OR: [{ createdAt: { gte: since } }, openInternalRequisition] } : {},
    ],
    ...(status && { status }),
    ...(supplierId && { supplierId }),
    isDeleted: false,
  }
  return paginate(
    page,
    (args) => db.internalRequisition.findMany({ where, include: summaryInclude, orderBy: { id: "desc" }, ...args }),
    () => db.internalRequisition.count({ where }),
  )
}

/** List rows of just these internal requisitions, e.g. the ones a live `internalRequisition` event named. */
export function listInternalRequisitionsByIds(ids: number[]) {
  return db.internalRequisition.findMany({ where: { id: { in: ids }, isDeleted: false }, include: summaryInclude, orderBy: { id: "desc" } })
}

export async function getInternalRequisition(id: number) {
  const [requisition, approvals] = await Promise.all([
    db.internalRequisition.findUnique({ where: { id }, include: detailInclude }),
    listApprovals(SCREEN, id),
  ])
  if (!requisition || requisition.isDeleted) throw new NotFoundError("Internal requisition", String(id))
  return { ...requisition, approvals, approvedAutomatically: approvals.some((approval) => approval.isAutomatic) }
}

export async function createInternalRequisition({ items, ...data }: CreateInternalRequisitionBody, actor: Actor, requestKey?: string) {
  await assertActiveSupplier(data.supplierId)
  const lines = await buildLines(items)

  const { id } = await db.$transaction(async (tx) => {
    const made = await documentMadeWith(tx, "InternalRequisition", requestKey)
    if (made) return { id: made }
    const status = await savedStatus(SCREEN, tx)
    const requisition = await tx.internalRequisition.create({
      data: {
        ...data,
        internalRequisitionNumber: await nextDocumentNumber(tx, "IR", actor.branchId),
        requestKey,
        status,
        branchId: actor.branchId,
        createdBy: actor.id,
      },
    })
    await tx.internalRequisitionItem.createMany({
      data: lines.map((line) => ({ ...line, internalRequisitionId: requisition.id, createdBy: actor.id })),
    })
    if (status === "approved") await approveOnSave(tx, SCREEN, requisition.id, actor)
    return requisition
  })
  return getInternalRequisition(id)
}

/**
 * Pending and rejected only. Sending `items` replaces every line, with the products' current stock figures. Every save
 * sets the status again as on create, so editing a rejected IR submits it again.
 */
export async function updateInternalRequisition(id: number, { items, ...data }: UpdateInternalRequisitionBody, actor: Actor) {
  if (data.supplierId) await assertActiveSupplier(data.supplierId)
  const lines = items && (await buildLines(items))

  await db.$transaction(async (tx) => {
    // Locks the row, so an edit can't cross an approval, a cancel or another edit.
    await tx.$executeRaw`SELECT 1 FROM "InternalRequisition" WHERE id = ${id} FOR UPDATE`
    const before = await tx.internalRequisition.findUnique({ where: { id }, select: { status: true, isDeleted: true } })
    if (!before || before.isDeleted) throw new NotFoundError("Internal requisition", String(id))
    if (before.status !== "pending" && before.status !== "rejected") throw new InternalRequisitionNotEditableError(id, before.status)

    const modified = { modifiedBy: actor.id, modifiedAt: new Date() }
    if (lines) {
      await tx.internalRequisitionItem.updateMany({ where: { internalRequisitionId: id, isDeleted: false }, data: { isDeleted: true, ...modified } })
      await tx.internalRequisitionItem.createMany({ data: lines.map((line) => ({ ...line, internalRequisitionId: id, createdBy: actor.id })) })
    }
    const status = await savedStatus(SCREEN, tx)
    await tx.internalRequisition.update({ where: { id }, data: { ...data, status, ...modified } })
    if (status === "approved") await approveOnSave(tx, SCREEN, id, actor)
  })
  return getInternalRequisition(id)
}

export function approveInternalRequisition(id: number, actor: Actor) {
  return decide(id, "approved", undefined, actor)
}

export function rejectInternalRequisition(id: number, reason: string, actor: Actor) {
  return decide(id, "rejected", reason, actor)
}

/**
 * "Create draft GRN" and "Finalize and create GRN" of an approved international IR: makes its draft GRN and sets the
 * IR to grnCreated, its last step. A local IR's GRN comes from its purchase order.
 */
export async function createGoodsReceivedNoteFromRequisition(id: number, actor: Actor, requestKey?: string) {
  const goodsReceivedNoteId = await db.$transaction(async (tx) => {
    const made = await documentMadeWith(tx, "GoodsReceivedNote", requestKey)
    if (made) return made
    const requisition = await lockRequisition(tx, id)
    if (!requisition.isInternational) {
      throw new InternalRequisitionSourceError(`${requisition.internalRequisitionNumber} is local: its GRN is created from its purchase order`)
    }

    const created = await createDraftGoodsReceivedNote(tx, id, actor, requestKey)
    await tx.internalRequisition.update({ where: { id }, data: { status: "grnCreated", modifiedBy: actor.id, modifiedAt: new Date() } })
    return created
  })
  return getGoodsReceivedNote(goodsReceivedNoteId)
}

/**
 * Cancels the IR: pending or rejected → cancelled, approved → cancelledAfterApproved, poCreated or grnCreated →
 * cancelledAfterFinalized. Refused while its purchase order or GRN is alive: that one is cancelled first.
 */
export async function cancelInternalRequisition(id: number, reason: string, actor: Actor) {
  await db.$transaction(async (tx) => {
    const requisition = await lockRequisition(tx, id)
    const { purchaseOrder } = requisition
    const note = requisition.goodsReceivedNotes[0]
    if (cancelledStatuses.includes(requisition.status)) throw new InternalRequisitionCancelledError(id)
    if (purchaseOrder && !CANCELLED_PURCHASE_ORDER_STATUSES.includes(purchaseOrder.status)) {
      throw new InternalRequisitionNotCancellableError(purchaseOrder.purchaseOrderNumber)
    }
    if (note && note.status !== "cancelled") throw new InternalRequisitionNotCancellableError(note.grnNumber)

    const now = new Date()
    await tx.internalRequisition.update({
      where: { id },
      data: {
        status: cancelledStatusOf(requisition.status),
        cancelReason: reason,
        cancelledBy: actor.id,
        cancelledAt: now,
        modifiedBy: actor.id,
        modifiedAt: now,
      },
    })
  })
  return getInternalRequisition(id)
}

/** Approves or rejects a pending IR and records the decision in the same transaction. */
async function decide(id: number, decision: "approved" | "rejected", reason: string | undefined, actor: Actor) {
  await db.$transaction(async (tx) => {
    // Only while pending; the condition is in the update, so two approvers can't both decide.
    const { count } = await tx.internalRequisition.updateMany({
      where: { id, status: "pending", isDeleted: false },
      data: { status: decision, modifiedBy: actor.id, modifiedAt: new Date() },
    })
    if (count === 0) {
      const requisition = await tx.internalRequisition.findUnique({ where: { id }, select: { status: true, isDeleted: true } })
      if (!requisition || requisition.isDeleted) throw new NotFoundError("Internal requisition", String(id))
      throw new InternalRequisitionNotPendingError(id, requisition.status)
    }
    await recordApproval(tx, { screen: SCREEN, documentId: id, decision, ...(reason !== undefined && { reason }) }, actor)
  })
  return getInternalRequisition(id)
}

/**
 * Locks the IR row (every write about an IR, its PO and its GRN locks it first) and returns it with its PO and GRN.
 * 404 when it doesn't exist or is deleted.
 */
async function lockRequisition(tx: Prisma.TransactionClient, id: number) {
  await tx.$executeRaw`SELECT 1 FROM "InternalRequisition" WHERE id = ${id} FOR UPDATE`
  const requisition = await tx.internalRequisition.findUnique({
    where: { id },
    select: {
      internalRequisitionNumber: true,
      status: true,
      isInternational: true,
      isDeleted: true,
      purchaseOrder: { select: { purchaseOrderNumber: true, status: true } },
      goodsReceivedNotes: { where: { isDeleted: false }, select: { grnNumber: true, status: true } },
    },
  })
  if (!requisition || requisition.isDeleted) throw new NotFoundError("Internal requisition", String(id))
  return requisition
}

function cancelledStatusOf(status: InternalRequisitionStatus): InternalRequisitionStatus {
  if (status === "approved") return "cancelledAfterApproved"
  if (status === "poCreated" || status === "grnCreated") return "cancelledAfterFinalized"
  return "cancelled"
}

/** Each line numbered, with the product's available stock copied as it is now (the line's stockInHand). */
async function buildLines(items: InternalRequisitionItemInput[]) {
  const products = await db.product.findMany({
    where: { id: { in: items.map((item) => item.productId) } },
    select: { id: true, stockAvailable: true, isDeleted: true },
  })
  const byId = new Map(products.map((product) => [product.id, product]))

  return items.map((item, index) => {
    const lineNo = index + 1
    const product = byId.get(item.productId)
    if (!product || product.isDeleted) throw new BadRequestError(`Line ${lineNo}: product ${item.productId} doesn't exist or is deleted`)
    return {
      lineNo,
      productId: product.id,
      quantity: item.quantity,
      stockInHand: product.stockAvailable,
    }
  })
}

async function assertActiveSupplier(id: string) {
  const supplier = await db.supplier.findUnique({ where: { id }, select: { isDeleted: true } })
  if (!supplier || supplier.isDeleted) throw new BadRequestError(`Supplier ${id} doesn't exist or is deleted`)
}
