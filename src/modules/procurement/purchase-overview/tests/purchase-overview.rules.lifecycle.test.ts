import { describe, expect, it } from "vitest"
import type { GoodsReceivedNoteStatus, InternalRequisitionStatus, PurchaseOrderStatus } from "#generated/prisma/client.js"
import { procurementStage, procurementSteps, type ProcurementLifecycleOrder } from "../purchase-overview.rules.lifecycle.js"

const at = new Date("2026-11-19T04:30:00Z")
const ann = { name: "Ann" }
const done = { createdAt: at, creator: ann }
const decided = { ...done, isAutomatic: false }
const automatic = { ...done, isAutomatic: true }

const order = (
  status: InternalRequisitionStatus,
  changes: {
    international?: boolean
    po?: PurchaseOrderStatus
    grn?: GoodsReceivedNoteStatus
    automaticApproval?: boolean
  } = {},
): ProcurementLifecycleOrder => {
  const approval = changes.automaticApproval ? automatic : decided
  return {
    isInternational: changes.international ?? false,
    status,
    createdAt: at,
    creator: ann,
    approved: status === "pending" || status === "rejected" || status === "cancelled" ? null : approval,
    purchaseOrder: changes.po ? { ...done, status: changes.po, approved: changes.po === "pending" ? null : approval } : null,
    goodsReceivedNote: changes.grn ? { ...done, status: changes.grn, modifiedAt: at, deliveries: [done] } : null,
  }
}

const states = (o: ProcurementLifecycleOrder) => procurementSteps(o).map((step) => `${step.key}:${step.state}`)

describe("procurementStage", () => {
  it.each([
    [order("pending"), "requisitionPending"],
    [order("rejected"), "requisitionRejected"],
    [order("cancelled"), "requisitionCancelled"],
    [order("approved"), "requisitionApproved"],
    [order("poCreated", { po: "pending" }), "purchaseOrderPending"],
    [order("poCreated", { po: "rejected" }), "purchaseOrderRejected"],
    [order("poCreated", { po: "approved" }), "purchaseOrderApproved"],
    [order("poCreated", { po: "cancelled" }), "purchaseOrderCancelled"],
    [order("cancelledAfterFinalized", { po: "cancelledAfterApproved" }), "cancelledAfterApproval"],
    [order("cancelledAfterApproved", { international: true }), "cancelledAfterApproval"],
  ] as const)("is %# → %s before its GRN", (o, stage) => {
    expect(procurementStage(o)).toBe(stage)
  })

  it("follows the GRN once it is made", () => {
    expect(procurementStage(order("poCreated", { po: "grnCreated", grn: "draft" }))).toBe("goodsReceivedNoteDraft")
    expect(procurementStage(order("poCreated", { po: "grnCreated", grn: "partiallyCompleted" }))).toBe("partiallyReceived")
    expect(procurementStage(order("poCreated", { po: "grnCreated", grn: "completed" }))).toBe("completed")
    expect(procurementStage(order("grnCreated", { international: true, grn: "completedIncomplete" }))).toBe("completedIncomplete")
    expect(procurementStage(order("poCreated", { po: "grnCreated", grn: "cancelled" }))).toBe("goodsReceivedNoteCancelled")
  })
})

describe("procurementSteps", () => {
  it("goes through the purchase order for a local requisition", () => {
    expect(states(order("poCreated", { po: "pending" }))).toEqual([
      "requisition:done",
      "approved:done",
      "purchaseOrder:current",
      "poApproved:pending",
      "goodsReceivedNote:pending",
      "receiving:pending",
      "completed:pending",
    ])
  })

  it("skips the purchase order for an international requisition", () => {
    expect(states(order("grnCreated", { international: true, grn: "partiallyCompleted" }))).toEqual([
      "requisition:done",
      "approved:done",
      "goodsReceivedNote:done",
      "receiving:current",
      "completed:pending",
    ])
  })

  it("leaves out the Approved steps of documents approved automatically", () => {
    expect(states(order("poCreated", { po: "approved", automaticApproval: true }))).toEqual([
      "requisition:done",
      "purchaseOrder:current",
      "goodsReceivedNote:pending",
      "receiving:pending",
      "completed:pending",
    ])
  })

  it("marks where a rejected or cancelled order stopped", () => {
    expect(states(order("rejected")).slice(0, 2)).toEqual(["requisition:stopped", "approved:pending"])
    expect(states(order("cancelledAfterFinalized", { po: "cancelledAfterApproved" })).slice(2, 5)).toEqual([
      "purchaseOrder:done",
      "poApproved:stopped",
      "goodsReceivedNote:pending",
    ])
    expect(states(order("poCreated", { po: "grnCreated", grn: "cancelled" })).slice(3, 6)).toEqual([
      "poApproved:done",
      "goodsReceivedNote:stopped",
      "receiving:pending",
    ])
  })

  it("is all done once the GRN is completed, with the dates it knows", () => {
    const steps = procurementSteps(order("poCreated", { po: "grnCreated", grn: "completed" }))
    expect(steps.every((step) => step.state === "done")).toBe(true)
    expect(steps.find((step) => step.key === "poApproved")).toMatchObject({ at, by: "Ann" })
    expect(steps.find((step) => step.key === "completed")).toMatchObject({ at, by: null })
  })
})
