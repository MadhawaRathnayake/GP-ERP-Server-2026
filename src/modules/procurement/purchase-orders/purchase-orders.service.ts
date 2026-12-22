import { Prisma, type PurchaseOrderStatus } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { BadRequestError, ForbiddenError, NotFoundError } from "#http/errors.js"
import { paginate, searchWords } from "#http/pagination.js"
import type { Actor } from "#security/auth.plugin.js"
import type { PermissionKey } from "#security/permissions.js"
import { approveOnSave, listApprovals, recordApproval, savedStatus } from "#modules/admin/approvals/approvals.service.js"
import {
  createDraftGoodsReceivedNote,
  getGoodsReceivedNote,
} from "#modules/procurement/goods-received-notes/goods-received-notes.service.js"
import { nextDocumentNumber } from "#modules/system/numbers/numbers.service.js"
import { lineAmounts, quotationTotals, roundMoney } from "#money/lineAmounts.js"
import { getSettings, today } from "#modules/admin/settings/settings.service.js"
import {
  PurchaseOrderCancelledError,
  PurchaseOrderNotCancellableError,
  PurchaseOrderNotEditableError,
  PurchaseOrderNotPendingError,
  PurchaseOrderSourceError,
} from "./purchase-orders.errors.js"
import type {
  CreatePurchaseOrderBody,
  ListPurchaseOrdersQuery,
  PurchaseOrderItemInput,
  UpdatePurchaseOrderBody,
} from "./purchase-orders.schema.js"
import { documentMadeWith } from "#http/requestKey.js"

// An order to the supplier for a local internal requisition (international IRs have none), the second step of
// IR → purchase order → GRN (docs/decisions/document-lifecycles.md). It doesn't move stock. Saving the PO is the IR's
// last step (→ poCreated); saving the first PO of a pending IR approves the IR in the same transaction ("Approve &
// create purchase order"). The lines are the IR's products, repriced, discounted, with other quantities or fewer of
// them; never others. The server works out every amount (#money/lineAmounts.ts) with the VAT rate from the settings.
// Saving starts the PO as pending, or as approved when Admin → Approvals says purchase orders don't need approval. A
// pending PO is approved or rejected; a pending or rejected one can be edited, and editing a rejected one submits it
// again. Its last step makes the draft GRN (→ grnCreated). Cancelling never touches the IR or the GRN: it's refused
// while the GRN is alive. Every write locks the IR row first, then the PO's.

const SCREEN = "PURCHASE_ORDERS"

const person = { select: { id: true, name: true } } as const

const summaryInclude = {
  internalRequisition: { select: { id: true, internalRequisitionNumber: true } },
  supplier: { select: { id: true, code: true, name: true } },
  creator: person,
} satisfies Prisma.PurchaseOrderInclude

// The detail also carries what the printed PO shows.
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
  items: {
    where: { isDeleted: false },
    orderBy: { lineNo: "asc" },
    include: { product: { select: { sku: true, title: true, imageUrl: true } } },
  },
  canceller: person,
} satisfies Prisma.PurchaseOrderInclude

export const CANCELLED_PURCHASE_ORDER_STATUSES: PurchaseOrderStatus[] = ["cancelled", "cancelledAfterApproved", "cancelledAfterFinalized"]

// POs still under way: waiting for approval or for their GRN, or with goods still to arrive (their GRN still open).
// `since` keeps them in a list however old they are. A rejected one brings no goods, so it isn't.
const openPurchaseOrder: Prisma.PurchaseOrderWhereInput = {
  OR: [
    { status: { in: ["pending", "approved"] } },
    {
      status: "grnCreated",
      internalRequisition: { goodsReceivedNotes: { none: { status: { in: ["completed", "completedIncomplete", "cancelled"] }, isDeleted: false } } },
    },
  ],
}

export function listPurchaseOrders({ q, since, status, supplierId, ...page }: ListPurchaseOrdersQuery) {
  const where: Prisma.PurchaseOrderWhereInput = {
    AND: [
      // Every word must match one of these.
      ...searchWords(q).map((word) => {
        const contains = { contains: word, mode: "insensitive" as const }
        return {
          OR: [
            { purchaseOrderNumber: contains },
            { internalRequisition: { internalRequisitionNumber: contains } },
            { supplier: { code: contains } },
            { supplier: { name: contains } },
          ],
        }
      }),
      since ? { OR: [{ createdAt: { gte: since } }, openPurchaseOrder] } : {},
    ],
    ...(status && { status }),
    ...(supplierId && { supplierId }),
    isDeleted: false,
  }
  return paginate(
    page,
    (args) => db.purchaseOrder.findMany({ where, include: summaryInclude, orderBy: { id: "desc" }, ...args }),
    () => db.purchaseOrder.count({ where }),
  )
}

/** List rows of just these purchase orders, e.g. the ones a live `purchaseOrder` event named. */
export function listPurchaseOrdersByIds(ids: number[]) {
  return db.purchaseOrder.findMany({ where: { id: { in: ids }, isDeleted: false }, include: summaryInclude, orderBy: { id: "desc" } })
}

export async function getPurchaseOrder(id: number) {
  const [order, approvals] = await Promise.all([
    db.purchaseOrder.findUnique({ where: { id }, include: detailInclude }),
    listApprovals(SCREEN, id),
  ])
  if (!order || order.isDeleted) throw new NotFoundError("Purchase order", String(id))
  return { ...order, approvals, approvedAutomatically: approvals.some((approval) => approval.isAutomatic) }
}

/**
 * From a local IR that is approved, or pending: then this save approves it too, which needs
 * INTERNAL_REQUISITIONS.APPROVE as well.
 */
export async function createPurchaseOrder(
  { internalRequisitionId, items, ...data }: CreatePurchaseOrderBody,
  actor: Actor,
  permissions: readonly PermissionKey[],
  requestKey?: string,
) {
  const { timezone, vatRate } = await getSettings()
  await assertActiveSupplier(data.supplierId)

  const { id } = await db.$transaction(async (tx) => {
    const made = await documentMadeWith(tx, "PurchaseOrder", requestKey)
    if (made) return { id: made }
    // Locks the IR, so it can't be approved, rejected, cancelled or given another PO meanwhile.
    await tx.$executeRaw`SELECT 1 FROM "InternalRequisition" WHERE id = ${internalRequisitionId} FOR UPDATE`
    const requisition = await tx.internalRequisition.findUnique({
      where: { id: internalRequisitionId },
      select: {
        internalRequisitionNumber: true,
        status: true,
        isInternational: true,
        isDeleted: true,
        purchaseOrder: { select: { purchaseOrderNumber: true } },
        items: { where: { isDeleted: false }, select: { productId: true } },
      },
    })
    if (!requisition || requisition.isDeleted) throw new BadRequestError(`Internal requisition ${internalRequisitionId} doesn't exist or is deleted`)
    const number = requisition.internalRequisitionNumber
    if (requisition.isInternational) throw new PurchaseOrderSourceError(`${number} is international, so it has no purchase order`)
    if (requisition.purchaseOrder) throw new PurchaseOrderSourceError(`${number} already has purchase order ${requisition.purchaseOrder.purchaseOrderNumber}`)
    if (requisition.status !== "pending" && requisition.status !== "approved") {
      throw new PurchaseOrderSourceError(`${number} must be pending or approved to get a purchase order`)
    }
    if (requisition.status === "pending" && !permissions.includes("INTERNAL_REQUISITIONS.APPROVE")) throw new ForbiddenError("INTERNAL_REQUISITIONS.APPROVE")
    if (requisition.status === "pending") {
      await recordApproval(tx, { screen: "INTERNAL_REQUISITIONS", documentId: internalRequisitionId, decision: "approved" }, actor)
    }
    await tx.internalRequisition.update({ where: { id: internalRequisitionId }, data: { status: "poCreated", modifiedBy: actor.id, modifiedAt: new Date() } })

    const lines = buildLines(items, new Set(requisition.items.map((item) => item.productId)), vatRate)
    const status = await savedStatus(SCREEN, tx)
    const order = await tx.purchaseOrder.create({
      data: {
        ...data,
        purchaseOrderNumber: await nextDocumentNumber(tx, "PO", actor.branchId),
        requestKey,
        internalRequisitionId,
        purchaseOrderDate: data.purchaseOrderDate ?? today(timezone),
        status,
        ...quotationTotals(lines),
        branchId: actor.branchId,
        createdBy: actor.id,
      },
    })
    await tx.purchaseOrderItem.createMany({ data: lines.map((line) => ({ ...line, purchaseOrderId: order.id, createdBy: actor.id })) })
    if (status === "approved") await approveOnSave(tx, SCREEN, order.id, actor)
    return order
  })
  return getPurchaseOrder(id)
}

/**
 * Pending and rejected only. Sending `items` replaces every line, with the current VAT rate. Every save sets the status
 * again as on create, so editing a rejected PO submits it again.
 */
export async function updatePurchaseOrder(id: number, { items, ...data }: UpdatePurchaseOrderBody, actor: Actor) {
  if (data.supplierId) await assertActiveSupplier(data.supplierId)
  const { vatRate } = await getSettings()

  await db.$transaction(async (tx) => {
    // Locks the row, so an edit can't cross an approval, a cancel or another edit.
    await tx.$executeRaw`SELECT 1 FROM "PurchaseOrder" WHERE id = ${id} FOR UPDATE`
    const before = await tx.purchaseOrder.findUnique({
      where: { id },
      select: {
        status: true,
        isDeleted: true,
        internalRequisition: { select: { items: { where: { isDeleted: false }, select: { productId: true } } } },
      },
    })
    if (!before || before.isDeleted) throw new NotFoundError("Purchase order", String(id))
    if (before.status !== "pending" && before.status !== "rejected") throw new PurchaseOrderNotEditableError(id, before.status)

    const modified = { modifiedBy: actor.id, modifiedAt: new Date() }
    const lines = items && buildLines(items, new Set(before.internalRequisition.items.map((item) => item.productId)), vatRate)
    if (lines) {
      await tx.purchaseOrderItem.updateMany({ where: { purchaseOrderId: id, isDeleted: false }, data: { isDeleted: true, ...modified } })
      await tx.purchaseOrderItem.createMany({ data: lines.map((line) => ({ ...line, purchaseOrderId: id, createdBy: actor.id })) })
    }
    const status = await savedStatus(SCREEN, tx)
    await tx.purchaseOrder.update({ where: { id }, data: { ...data, ...(lines && quotationTotals(lines)), status, ...modified } })
    if (status === "approved") await approveOnSave(tx, SCREEN, id, actor)
  })
  return getPurchaseOrder(id)
}

export function approvePurchaseOrder(id: number, actor: Actor) {
  return decide(id, "approved", undefined, actor)
}

export function rejectPurchaseOrder(id: number, reason: string, actor: Actor) {
  return decide(id, "rejected", reason, actor)
}

/**
 * "Create draft GRN" and "Finalize and create GRN" of an approved PO: makes the order's draft GRN and sets the PO to
 * grnCreated, its last step.
 */
export async function createGoodsReceivedNoteFromPurchaseOrder(id: number, actor: Actor, requestKey?: string) {
  const goodsReceivedNoteId = await db.$transaction(async (tx) => {
    const made = await documentMadeWith(tx, "GoodsReceivedNote", requestKey)
    if (made) return made
    const order = await lockPurchaseOrder(tx, id)

    const created = await createDraftGoodsReceivedNote(tx, order.internalRequisitionId, actor, requestKey)
    await tx.purchaseOrder.update({ where: { id }, data: { status: "grnCreated", modifiedBy: actor.id, modifiedAt: new Date() } })
    return created
  })
  return getGoodsReceivedNote(goodsReceivedNoteId)
}

/**
 * Cancels the PO: pending or rejected → cancelled, approved → cancelledAfterApproved, grnCreated →
 * cancelledAfterFinalized. Refused while its GRN is alive. Its IR stays as it is (decision 3).
 */
export async function cancelPurchaseOrder(id: number, reason: string, actor: Actor) {
  await db.$transaction(async (tx) => {
    const order = await lockPurchaseOrder(tx, id)
    const note = await tx.goodsReceivedNote.findFirst({
      where: { internalRequisitionId: order.internalRequisitionId, isDeleted: false },
      select: { grnNumber: true, status: true },
    })
    if (CANCELLED_PURCHASE_ORDER_STATUSES.includes(order.status)) throw new PurchaseOrderCancelledError(id)
    if (note && note.status !== "cancelled") throw new PurchaseOrderNotCancellableError(note.grnNumber)

    const now = new Date()
    await tx.purchaseOrder.update({
      where: { id },
      data: {
        status: cancelledStatusOf(order.status),
        cancelReason: reason,
        cancelledBy: actor.id,
        cancelledAt: now,
        modifiedBy: actor.id,
        modifiedAt: now,
      },
    })
  })
  return getPurchaseOrder(id)
}

/** Approves or rejects a pending PO and records the decision in the same transaction. */
async function decide(id: number, decision: "approved" | "rejected", reason: string | undefined, actor: Actor) {
  await db.$transaction(async (tx) => {
    // Only while pending; the condition is in the update, so two approvers can't both decide.
    const { count } = await tx.purchaseOrder.updateMany({
      where: { id, status: "pending", isDeleted: false },
      data: { status: decision, modifiedBy: actor.id, modifiedAt: new Date() },
    })
    if (count === 0) {
      const order = await tx.purchaseOrder.findUnique({ where: { id }, select: { status: true, isDeleted: true } })
      if (!order || order.isDeleted) throw new NotFoundError("Purchase order", String(id))
      throw new PurchaseOrderNotPendingError(id, order.status)
    }
    await recordApproval(tx, { screen: SCREEN, documentId: id, decision, ...(reason !== undefined && { reason }) }, actor)
  })
  return getPurchaseOrder(id)
}

/** Locks the PO's IR, then the PO, and returns the PO. 404 when it doesn't exist or is deleted. */
async function lockPurchaseOrder(tx: Prisma.TransactionClient, id: number) {
  const found = await tx.purchaseOrder.findUnique({ where: { id }, select: { internalRequisitionId: true, isDeleted: true } })
  if (!found || found.isDeleted) throw new NotFoundError("Purchase order", String(id))
  await tx.$executeRaw`SELECT 1 FROM "InternalRequisition" WHERE id = ${found.internalRequisitionId} FOR UPDATE`
  await tx.$executeRaw`SELECT 1 FROM "PurchaseOrder" WHERE id = ${id} FOR UPDATE`
  return tx.purchaseOrder.findUniqueOrThrow({ where: { id }, select: { status: true, internalRequisitionId: true } })
}

function cancelledStatusOf(status: PurchaseOrderStatus): PurchaseOrderStatus {
  if (status === "approved") return "cancelledAfterApproved"
  if (status === "grnCreated") return "cancelledAfterFinalized"
  return "cancelled"
}

/** Each line numbered, checked to be one of the IR's products, with the VAT rate and its amounts. */
function buildLines(items: PurchaseOrderItemInput[], requisitionProductIds: Set<string>, vatRate: number) {
  const taxRate = new Prisma.Decimal(vatRate)
  return items.map((item, index) => {
    const lineNo = index + 1
    if (!requisitionProductIds.has(item.productId)) {
      throw new BadRequestError(`Line ${lineNo}: product ${item.productId} isn't on the internal requisition`)
    }
    const pricing = {
      quantity: item.quantity,
      unitPrice: roundMoney(item.unitPrice),
      discountType: item.discountType,
      discountValue: roundMoney(item.discountValue),
      taxRate,
    }
    const amounts = lineAmounts(pricing)
    if (amounts.discountAmount.gt(amounts.subtotal)) throw new BadRequestError(`Line ${lineNo}: the discount is more than the line subtotal`)
    return { lineNo, productId: item.productId, ...pricing, ...amounts }
  })
}

async function assertActiveSupplier(id: string) {
  const supplier = await db.supplier.findUnique({ where: { id }, select: { isDeleted: true } })
  if (!supplier || supplier.isDeleted) throw new BadRequestError(`Supplier ${id} doesn't exist or is deleted`)
}
