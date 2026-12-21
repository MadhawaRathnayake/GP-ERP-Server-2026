import type {
  GoodsReceivedNoteStatus,
  InternalRequisitionStatus,
  PurchaseOrderStatus,
} from "#generated/prisma/client.js"
import { stepStates, type StepState } from "#modules/sales/sales-overview/sales-overview.rules.lifecycle.js"

// How far a procurement order (an internal requisition and what came of it) has got, worked out from its documents on
// every read (nothing about it is stored):
//   requisition → approved → purchaseOrder → poApproved → receiving → received → completed
// An international requisition has no purchase order, so no PO steps. receiving = the first delivery is recorded;
// received = everything ordered has arrived; completed = the GRN is completed (the serial numbers are in too).
// Pure: no database.

export const PROCUREMENT_STEPS = ["requisition", "approved", "purchaseOrder", "poApproved", "receiving", "received", "completed"] as const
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
  "partiallyReceived",
  "finalizedWithoutSerials", // everything has arrived; some serial numbers weren't added (optional)
  "completed",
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

// The parts of an order the lifecycle reads.
export interface ProcurementLifecycleOrder {
  isInternational: boolean
  status: InternalRequisitionStatus
  createdAt: Date
  creator: Person
  approved: Recorded | null // the requisition's latest approval
  purchaseOrder: (Recorded & { status: PurchaseOrderStatus; approved: Recorded | null }) | null
  goodsReceivedNote: { status: GoodsReceivedNoteStatus; modifiedAt: Date | null; deliveries: Recorded[] } | null
  outstandingQuantity: number // units ordered and not received yet
}

export function procurementStage(order: ProcurementLifecycleOrder): ProcurementStage {
  const { purchaseOrder: po, goodsReceivedNote: grn } = order
  if (grn) {
    if (grn.status === "completed") return "completed"
    return order.outstandingQuantity > 0 ? "partiallyReceived" : "finalizedWithoutSerials"
  }
  switch (order.status) {
    case "pending":
      return "requisitionPending"
    case "rejected":
      return "requisitionRejected"
    case "cancelled":
      return "requisitionCancelled"
    case "cancelledAfterApproved":
      // Cancelling a purchase order cancels its requisition too; a PO cancelled while pending stopped at the PO.
      return po?.status === "cancelled" ? "purchaseOrderCancelled" : "cancelledAfterApproval"
    case "approved":
      if (!po) return "requisitionApproved"
      switch (po.status) {
        case "pending":
          return "purchaseOrderPending"
        case "rejected":
          return "purchaseOrderRejected"
        case "cancelled":
          return "purchaseOrderCancelled"
        case "cancelledAfterApproved":
          return "cancelledAfterApproval"
        case "approved":
        case "completed": // completed comes with its GRN, so this is only a safe fallback
          return "purchaseOrderApproved"
      }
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
    case "partiallyReceived":
      return { step: "receiving", stopped: false }
    case "finalizedWithoutSerials":
      return { step: "received", stopped: false }
    case "completed":
      return { step: "completed", stopped: false }
  }
}

const person = (user: Person | undefined) => user?.name ?? null
const recorded = (entry: Recorded | null | undefined) => ({ at: entry?.createdAt ?? null, by: person(entry?.creator) })

/** The steps this order goes through, each with its state, and when and by whom it was reached where that's known. */
export function procurementSteps(order: ProcurementLifecycleOrder, stage = procurementStage(order)): ProcurementStep[] {
  const keys = PROCUREMENT_STEPS.filter((key) => !order.isInternational || (key !== "purchaseOrder" && key !== "poApproved"))
  const deliveries = order.goodsReceivedNote?.deliveries ?? []
  const when: Record<ProcurementStepKey, Pick<ProcurementStep, "at" | "by">> = {
    requisition: recorded(order),
    approved: recorded(order.approved),
    purchaseOrder: recorded(order.purchaseOrder),
    poApproved: recorded(order.purchaseOrder?.approved),
    receiving: recorded(deliveries[0]),
    received: recorded(order.outstandingQuantity === 0 ? deliveries.at(-1) : null),
    completed: { at: order.goodsReceivedNote?.status === "completed" ? order.goodsReceivedNote.modifiedAt : null, by: null },
  }
  const { step, stopped } = reachedStep(stage, order.purchaseOrder !== null)
  return stepStates(keys, step, stopped).map(({ key, state }) =>
    state === "pending" ? { key, state, at: null, by: null } : { key, state, ...when[key] },
  )
}
