import type {
  GoodsReceivedNoteStatus,
  InternalRequisitionStatus,
  PurchaseOrderStatus,
} from "#generated/prisma/client.js"
import { stepStates, type StepState } from "#modules/sales/sales-overview/sales-overview.rules.lifecycle.js"

// How far a procurement order (an internal requisition and what came of it) has got, worked out from its documents on
// every read (nothing about it is stored), as docs/decisions/document-lifecycles.md describes:
//   requisition → approved → purchaseOrder → poApproved → goodsReceivedNote → receiving → completed
// An international requisition has no purchase order, so no PO steps. goodsReceivedNote = the draft GRN is made;
// receiving = it is partially completed (goods in stock); completed = completed, in full or not. An Approved step is
// left out when the document was approved automatically, saved while approval was off (decision 8).
// Pure: no database.

export const PROCUREMENT_STEPS = ["requisition", "approved", "purchaseOrder", "poApproved", "goodsReceivedNote", "receiving", "completed"] as const
export type ProcurementStepKey = (typeof PROCUREMENT_STEPS)[number]

/** Where an order is, in one word; the client words it. */
export const PROCUREMENT_STAGES = [
  "requisitionPending",
  "requisitionRejected",
  "requisitionCancelled",
  "requisitionApproved",
  "purchaseOrderPending",
  "purchaseOrderRejected",
  "purchaseOrderCancelled", // cancelled before it was approved
  "purchaseOrderApproved",
  "cancelledAfterApproval", // the approved purchase order, or an approved international requisition, was cancelled
  "goodsReceivedNoteDraft",
  "goodsReceivedNoteCancelled",
  "partiallyReceived",
  "completed",
  "completedIncomplete",
] as const
export type ProcurementStage = (typeof PROCUREMENT_STAGES)[number]

export interface ProcurementStep {
  key: ProcurementStepKey
  state: StepState
  at: Date | null
  by: string | null
}

type Person = { name: string } | null

/** A decision from the Approval table, or a document's creation: when, and by whom. */
export interface Recorded {
  createdAt: Date
  creator: Person
}

/** An approval decision: automatic when the document was saved while approval was off. */
export type Approved = Recorded & { isAutomatic: boolean }

// The parts of an order the lifecycle reads.
export interface ProcurementLifecycleOrder {
  isInternational: boolean
  status: InternalRequisitionStatus
  createdAt: Date
  creator: Person
  approved: Approved | null // the requisition's latest approval
  purchaseOrder: (Recorded & { status: PurchaseOrderStatus; approved: Approved | null }) | null
  goodsReceivedNote: (Recorded & { status: GoodsReceivedNoteStatus; modifiedAt: Date | null; deliveries: Recorded[] }) | null
}

export function procurementStage(order: ProcurementLifecycleOrder): ProcurementStage {
  const { purchaseOrder: po, goodsReceivedNote: grn } = order
  if (grn) return goodsReceivedNoteStage(grn.status)
  if (po) return purchaseOrderStage(po.status)
  switch (order.status) {
    case "pending":
      return "requisitionPending"
    case "rejected":
      return "requisitionRejected"
    case "cancelled":
      return "requisitionCancelled"
    case "cancelledAfterApproved":
    case "cancelledAfterFinalized":
      return "cancelledAfterApproval"
    case "approved":
    case "poCreated": // comes with its PO, so this is only a safe fallback
    case "grnCreated": // comes with its GRN, so this is only a safe fallback
      return "requisitionApproved"
  }
}

function goodsReceivedNoteStage(status: GoodsReceivedNoteStatus): ProcurementStage {
  switch (status) {
    case "draft":
      return "goodsReceivedNoteDraft"
    case "cancelled":
      return "goodsReceivedNoteCancelled"
    case "partiallyCompleted":
      return "partiallyReceived"
    case "completed":
      return "completed"
    case "completedIncomplete":
      return "completedIncomplete"
  }
}

function purchaseOrderStage(status: PurchaseOrderStatus): ProcurementStage {
  switch (status) {
    case "pending":
      return "purchaseOrderPending"
    case "rejected":
      return "purchaseOrderRejected"
    case "cancelled":
      return "purchaseOrderCancelled"
    case "cancelledAfterApproved":
    case "cancelledAfterFinalized":
      return "cancelledAfterApproval"
    case "approved":
    case "grnCreated": // comes with its GRN, so this is only a safe fallback
      return "purchaseOrderApproved"
  }
}

function reachedStep(stage: ProcurementStage, hasPurchaseOrder: boolean): { step: ProcurementStepKey; stopped: boolean } {
  switch (stage) {
    case "requisitionPending":
      return { step: "requisition", stopped: false }
    case "requisitionRejected":
    case "requisitionCancelled":
      return { step: "requisition", stopped: true }
    case "requisitionApproved":
      return { step: "approved", stopped: false }
    case "purchaseOrderPending":
      return { step: "purchaseOrder", stopped: false }
    case "purchaseOrderRejected":
    case "purchaseOrderCancelled":
      return { step: "purchaseOrder", stopped: true }
    case "purchaseOrderApproved":
      return { step: "poApproved", stopped: false }
    case "cancelledAfterApproval":
      return { step: hasPurchaseOrder ? "poApproved" : "approved", stopped: true }
    case "goodsReceivedNoteDraft":
      return { step: "goodsReceivedNote", stopped: false }
    case "goodsReceivedNoteCancelled":
      return { step: "goodsReceivedNote", stopped: true }
    case "partiallyReceived":
      return { step: "receiving", stopped: false }
    case "completed":
    case "completedIncomplete":
      return { step: "completed", stopped: false }
  }
}

const person = (user: Person | undefined) => user?.name ?? null
const recorded = (entry: Recorded | null | undefined) => ({ at: entry?.createdAt ?? null, by: person(entry?.creator) })

/** The steps this order goes through, each with its state, and when and by whom it was reached where that's known. */
export function procurementSteps(order: ProcurementLifecycleOrder, stage = procurementStage(order)): ProcurementStep[] {
  const { purchaseOrder, goodsReceivedNote } = order
  const skipped = new Set<ProcurementStepKey>([
    ...(order.isInternational ? (["purchaseOrder", "poApproved"] as const) : []),
    ...(order.approved?.isAutomatic ? (["approved"] as const) : []),
    ...(purchaseOrder?.approved?.isAutomatic ? (["poApproved"] as const) : []),
  ])
  const keys = PROCUREMENT_STEPS.filter((key) => !skipped.has(key))
  const deliveries = goodsReceivedNote?.deliveries ?? []
  const isFinished = goodsReceivedNote?.status === "completed" || goodsReceivedNote?.status === "completedIncomplete"
  const when: Record<ProcurementStepKey, Pick<ProcurementStep, "at" | "by">> = {
    requisition: recorded(order),
    approved: recorded(order.approved),
    purchaseOrder: recorded(purchaseOrder),
    poApproved: recorded(purchaseOrder?.approved),
    goodsReceivedNote: recorded(goodsReceivedNote),
    receiving: recorded(deliveries[0]),
    completed: { at: isFinished ? (goodsReceivedNote?.modifiedAt ?? null) : null, by: null },
  }
  const { step, stopped } = reachedStep(stage, purchaseOrder !== null)
  // A left-out step that was reached counts as reached at the step before it.
  const reached = PROCUREMENT_STEPS.slice(0, PROCUREMENT_STEPS.indexOf(step) + 1).findLast((key) => keys.includes(key)) ?? "requisition"
  return stepStates(keys, reached, stopped).map(({ key, state }) =>
    state === "pending" ? { key, state, at: null, by: null } : { key, state, ...when[key] },
  )
}
