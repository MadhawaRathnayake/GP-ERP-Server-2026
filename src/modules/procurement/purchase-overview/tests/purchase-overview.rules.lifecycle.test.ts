import { describe, expect, it } from "vitest"
import type { GoodsReceivedNoteStatus, InternalRequisitionStatus, PurchaseOrderStatus } from "#generated/prisma/client.js"
import { procurementStage, procurementSteps, type ProcurementLifecycleOrder } from "../purchase-overview.rules.lifecycle.js"

const at = new Date("2026-11-19T04:30:00Z")
const ann = { name: "Ann" }
const done = { createdAt: at, creator: ann }

const order = (
  status: InternalRequisitionStatus,
  changes: {
    international?: boolean
    po?: PurchaseOrderStatus
    grn?: GoodsReceivedNoteStatus
    outstanding?: number
  } = {},
): ProcurementLifecycleOrder => ({
  isInternational: changes.international ?? false,
  status,
  createdAt: at,
  creator: ann,
  approved: status === "pending" || status === "rejected" || status === "cancelled" ? null : done,
  purchaseOrder: changes.po ? { ...done, status: changes.po, approved: changes.po === "pending" ? null : done } : null,
  goodsReceivedNote: changes.grn ? { status: changes.grn, modifiedAt: at, deliveries: [done] } : null,
  outstandingQuantity: changes.outstanding ?? 0,
})

const states = (o: ProcurementLifecycleOrder) => procurementSteps(o).map((step) => `${step.key}:${step.state}`)

describe("procurementStage", () => {
  it.each([
    [order("pending"), "requisitionPending"],
    [order("rejected"), "requisitionRejected"],
    [order("cancelled"), "requisitionCancelled"],
    [order("approved"), "requisitionApproved"],
    [order("approved", { po: "pending" }), "purchaseOrderPending"],
    [order("approved", { po: "rejected" }), "purchaseOrderRejected"],
    [order("approved", { po: "approved" }), "purchaseOrderApproved"],
    [order("cancelledAfterApproved", { po: "cancelled" }), "purchaseOrderCancelled"],
    [order("cancelledAfterApproved", { po: "cancelledAfterApproved" }), "cancelledAfterApproval"],
    [order("cancelledAfterApproved", { international: true }), "cancelledAfterApproval"],
  ] as const)("is %# → %s before any goods arrive", (o, stage) => {
    expect(procurementStage(o)).toBe(stage)
  })

  it("follows the GRN once goods arrive", () => {
    expect(procurementStage(order("approved", { po: "approved", grn: "partiallyCompleted", outstanding: 3 }))).toBe("partiallyReceived")
    expect(procurementStage(order("approved", { po: "completed", grn: "finalizedWithoutSerials", outstanding: 0 }))).toBe("finalizedWithoutSerials")
    expect(procurementStage(order("approved", { po: "completed", grn: "completed" }))).toBe("completed")
  })

  it("calls it partly received while goods are still to come, even if serials are missing", () => {
    expect(procurementStage(order("approved", { po: "approved", grn: "partiallyCompleted", outstanding: 2 }))).toBe("partiallyReceived")
  })
})

describe("procurementSteps", () => {
  it("goes through the purchase order for a local requisition", () => {
    expect(states(order("approved", { po: "pending" }))).toEqual([
      "requisition:done",
      "approved:done",
      "purchaseOrder:current",
      "poApproved:pending",
      "receiving:pending",
      "received:pending",
      "completed:pending",
    ])
  })

  it("skips the purchase order for an international requisition", () => {
    expect(states(order("approved", { international: true, grn: "partiallyCompleted", outstanding: 1 }))).toEqual([
      "requisition:done",
      "approved:done",
      "receiving:current",
      "received:pending",
      "completed:pending",
    ])
  })

  it("marks where a rejected or cancelled order stopped", () => {
    expect(states(order("rejected")).slice(0, 2)).toEqual(["requisition:stopped", "approved:pending"])
    expect(states(order("cancelledAfterApproved", { po: "cancelledAfterApproved" })).slice(2, 5)).toEqual([
      "purchaseOrder:done",
      "poApproved:stopped",
      "receiving:pending",
    ])
    expect(states(order("cancelledAfterApproved", { international: true })).slice(0, 3)).toEqual([
      "requisition:done",
      "approved:stopped",
      "receiving:pending",
    ])
  })

  it("is all done once the GRN is completed, with the dates it knows", () => {
    const steps = procurementSteps(order("approved", { po: "completed", grn: "completed" }))
    expect(steps.every((step) => step.state === "done")).toBe(true)
    expect(steps.find((step) => step.key === "poApproved")).toMatchObject({ at, by: "Ann" })
    expect(steps.find((step) => step.key === "completed")).toMatchObject({ at, by: null })
  })
})
