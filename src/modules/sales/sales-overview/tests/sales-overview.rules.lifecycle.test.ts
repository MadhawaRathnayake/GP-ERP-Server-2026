import { describe, expect, it } from "vitest"
import type { InvoiceStatus, QuotationStatus, SalesDocumentType } from "#generated/prisma/client.js"
import {
  currentInvoice,
  salesStage,
  salesSteps,
  type LifecycleDeliveryNote,
  type LifecycleInvoice,
  type LifecycleOrder,
} from "../sales-overview.rules.lifecycle.js"

const ann = { name: "Ann" }
const at = new Date("2026-11-19T04:30:00Z")

const quotation = (status: QuotationStatus) => ({ status, createdAt: at, creator: ann, confirmedBy: null })

const note = (changes: Partial<LifecycleDeliveryNote> = {}): LifecycleDeliveryNote => ({
  status: "draft",
  itemVerifier: null,
  oldItemVerifierName: null,
  issuedAt: null,
  itemIssuer: null,
  oldItemIssuerName: null,
  deliveredAt: null,
  deliveredBy: null,
  ...changes,
})

let nextId = 1
const invoice = (status: InvoiceStatus, changes: Partial<LifecycleInvoice> = {}): LifecycleInvoice => ({
  id: nextId++,
  status,
  isImported: false,
  createdAt: at,
  creator: ann,
  finalizedAt: status === "draft" || status === "cancelled" ? null : at,
  finalizer: status === "draft" || status === "cancelled" ? null : ann,
  deliveryNote: null,
  ...changes,
})

const order = (
  q: QuotationStatus | null,
  invoices: LifecycleInvoice[] = [],
  type: SalesDocumentType = "sales",
): LifecycleOrder => ({ type, quotation: q ? quotation(q) : null, invoices })

const states = (o: LifecycleOrder) => salesSteps(o).map((step) => `${step.key}:${step.state}`)

describe("currentInvoice", () => {
  it("is the live invoice, even when a cancelled one is newer", () => {
    const live = invoice("draft", { id: 10 })
    expect(currentInvoice([invoice("cancelled", { id: 11 }), live])).toBe(live)
  })

  it("is the latest cancelled invoice when none is live", () => {
    const latest = invoice("cancelledAfterFinalized", { id: 21 })
    expect(currentInvoice([invoice("cancelled", { id: 20 }), latest])).toBe(latest)
  })

  it("is null without invoices", () => {
    expect(currentInvoice([])).toBeNull()
  })
})

describe("salesStage", () => {
  it.each([
    ["active", "quotationCreated"],
    ["paymentConfirmed", "paymentConfirmed"],
    ["creditConfirmed", "creditConfirmed"],
    ["cancelled", "quotationCancelled"],
    ["autoCancelled", "quotationAutoCancelled"],
    ["cancelledAfterPayment", "cancelledAfterPayment"],
    ["cancelledAfterCredit", "cancelledAfterCredit"],
    ["invoiceCreated", "invoiceNotLinked"],
  ] as const)("is %s → %s for a quotation without invoices", (status, stage) => {
    expect(salesStage(order(status))).toBe(stage)
  })

  it("follows the live invoice and its delivery note", () => {
    expect(salesStage(order("invoiceCreated", [invoice("draft")]))).toBe("invoiceDraft")
    expect(salesStage(order("invoiceCreated", [invoice("finalized", { deliveryNote: note() })]))).toBe("invoiced")
    const verified = note({ itemVerifier: ann })
    expect(salesStage(order("invoiceCreated", [invoice("finalized", { deliveryNote: verified })]))).toBe("deliveryVerified")
    const issued = note({ status: "issued", itemVerifier: ann, itemIssuer: { name: "Bob" }, issuedAt: at })
    expect(salesStage(order("invoiceCreated", [invoice("finalized", { deliveryNote: issued })]))).toBe("deliveryIssued")
  })

  it("counts an imported note's typed verifier", () => {
    const imported = note({ oldItemVerifierName: "Old Name" })
    expect(salesStage(order(null, [invoice("finalized", { deliveryNote: imported })]))).toBe("deliveryVerified")
  })

  it("says a cancelled invoice reopened the confirmed quotation", () => {
    expect(salesStage(order("paymentConfirmed", [invoice("cancelledAfterFinalized")]))).toBe("invoiceCancelled")
    expect(salesStage(order("creditConfirmed", [invoice("cancelled")]))).toBe("invoiceCancelled")
  })

  it("says how far a cancelled direct invoice got", () => {
    expect(salesStage(order(null, [invoice("cancelled")]))).toBe("cancelledAtDraft")
    expect(salesStage(order(null, [invoice("cancelledAfterFinalized")]))).toBe("cancelledAfterInvoiced")
  })
})

describe("salesSteps", () => {
  it("goes from quotation to issued for a sales quotation", () => {
    expect(states(order("paymentConfirmed"))).toEqual([
      "quotation:done",
      "confirmed:current",
      "invoiceDraft:pending",
      "invoiced:pending",
      "verified:pending",
      "issued:pending",
      "delivered:pending",
    ])
  })

  it("marks the step the order was cancelled at", () => {
    expect(states(order("cancelledAfterCredit"))).toEqual([
      "quotation:done",
      "confirmed:stopped",
      "invoiceDraft:pending",
      "invoiced:pending",
      "verified:pending",
      "issued:pending",
      "delivered:pending",
    ])
  })

  it("starts a direct invoice at its draft", () => {
    expect(states(order(null, [invoice("draft")]))).toEqual(["invoiceDraft:current", "invoiced:pending", "verified:pending", "issued:pending", "delivered:pending"])
  })

  it("ends a service order at invoiced, all done", () => {
    expect(states(order("invoiceCreated", [invoice("finalized")], "service"))).toEqual([
      "quotation:done",
      "confirmed:done",
      "invoiceDraft:done",
      "invoiced:done",
    ])
  })

  it("ends an imported invoice without a delivery note at invoiced", () => {
    expect(states(order(null, [invoice("finalized", { isImported: true })]))).toEqual(["invoiceDraft:done", "invoiced:done"])
  })

  it("waits at issued until the delivery note is confirmed delivered", () => {
    const issued = note({ status: "issued", itemVerifier: ann, itemIssuer: { name: "Bob" }, issuedAt: at })
    expect(states(order("invoiceCreated", [invoice("finalized", { deliveryNote: issued })])).slice(-2)).toEqual(["issued:current", "delivered:pending"])
  })

  it("is all done once the delivery note is delivered, with when and by whom", () => {
    const delivered = note({ status: "delivered", itemVerifier: ann, itemIssuer: { name: "Bob" }, issuedAt: at, deliveredAt: at, deliveredBy: { name: "Dan" } })
    const steps = salesSteps(order("invoiceCreated", [invoice("finalized", { deliveryNote: delivered })]))
    expect(steps.every((s) => s.state === "done")).toBe(true)
    expect(steps.at(-1)).toMatchObject({ key: "delivered", at, by: "Dan" })
  })

  it("tells when and by whom the reached steps were done, and nothing for the pending ones", () => {
    const steps = salesSteps(order("invoiceCreated", [invoice("finalized", { deliveryNote: note({ itemVerifier: { name: "Vic" } }) })]))
    expect(steps.find((s) => s.key === "invoiced")).toMatchObject({ at, by: "Ann" })
    expect(steps.find((s) => s.key === "verified")).toMatchObject({ state: "current", at: null, by: "Vic" })
    expect(steps.find((s) => s.key === "issued")).toMatchObject({ state: "pending", at: null, by: null })
  })
})
