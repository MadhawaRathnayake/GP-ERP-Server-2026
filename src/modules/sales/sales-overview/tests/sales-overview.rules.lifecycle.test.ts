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
  finalizedAt: status === "finalized" || status === "cancelledAfterFinalized" ? at : null,
  finalizer: status === "finalized" || status === "cancelledAfterFinalized" ? ann : null,
  itemPreparer: null,
  deliveryNotes: [],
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
    ["expired", "quotationExpired"],
    ["cancelledAfterPayment", "cancelledAfterPayment"],
    ["cancelledAfterCredit", "cancelledAfterCredit"],
    ["invoiceCreated", "invoiceNotLinked"],
  ] as const)("is %s → %s for a quotation without invoices", (status, stage) => {
    expect(salesStage(order(status))).toBe(stage)
  })

  it("follows the live invoice and its delivery note", () => {
    expect(salesStage(order("invoiceCreated", [invoice("draft")]))).toBe("invoiceDraft")
    expect(salesStage(order("invoiceCreated", [invoice("prepared")]))).toBe("invoicePrepared")
    expect(salesStage(order("invoiceCreated", [invoice("finalized", { deliveryNotes: [note()] })]))).toBe("invoiced")
    const verified = note({ itemVerifier: ann })
    expect(salesStage(order("invoiceCreated", [invoice("finalized", { deliveryNotes: [verified] })]))).toBe("deliveryVerified")
    const issued = note({ status: "issued", itemVerifier: ann, itemIssuer: { name: "Bob" }, issuedAt: at })
    expect(salesStage(order("invoiceCreated", [invoice("finalized", { deliveryNotes: [issued] })]))).toBe("deliveryIssued")
  })

  it("counts an imported note's typed verifier", () => {
    const imported = note({ oldItemVerifierName: "Old Name" })
    expect(salesStage(order(null, [invoice("finalized", { deliveryNotes: [imported] })]))).toBe("deliveryVerified")
  })

  it("waits for a new delivery note once the draft one is cancelled", () => {
    expect(salesStage(order("invoiceCreated", [invoice("finalized", { deliveryNotes: [note({ status: "cancelled" })] })]))).toBe("deliveryNoteCancelled")
    const renewed = [note(), note({ status: "cancelled" })]
    expect(salesStage(order("invoiceCreated", [invoice("finalized", { deliveryNotes: renewed })]))).toBe("invoiced")
  })

  it("says where a quotation's invoice was cancelled, as the quotation stays invoiceCreated", () => {
    expect(salesStage(order("invoiceCreated", [invoice("cancelled")]))).toBe("cancelledAtDraft")
    expect(salesStage(order("invoiceCreated", [invoice("cancelledAfterPrepared")]))).toBe("cancelledAtPrepared")
    expect(salesStage(order("cancelledAfterFinalized", [invoice("cancelledAfterFinalized")]))).toBe("cancelledAfterInvoiced")
  })

  it("says an invoice cancelled before these rules reopened the confirmed quotation", () => {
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
      "invoicePrepared:pending",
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
      "invoicePrepared:pending",
      "invoiced:pending",
      "verified:pending",
      "issued:pending",
      "delivered:pending",
    ])
  })

  it("keeps an expired quotation open at its quotation step", () => {
    expect(states(order("expired"))[0]).toBe("quotation:current")
  })

  it("starts a direct invoice at its draft", () => {
    expect(states(order(null, [invoice("draft")]))).toEqual([
      "invoiceDraft:current",
      "invoicePrepared:pending",
      "invoiced:pending",
      "verified:pending",
      "issued:pending",
      "delivered:pending",
    ])
  })

  it("names the item preparer on the prepared step", () => {
    const steps = salesSteps(order(null, [invoice("prepared", { itemPreparer: { name: "Pat" } })]))
    expect(steps.find((s) => s.key === "invoicePrepared")).toMatchObject({ state: "current", by: "Pat" })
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
    expect(states(order("invoiceCreated", [invoice("finalized", { deliveryNotes: [issued] })])).slice(-2)).toEqual(["issued:current", "delivered:pending"])
  })

  it("is all done once the delivery note is delivered, with when and by whom", () => {
    const delivered = note({ status: "delivered", itemVerifier: ann, itemIssuer: { name: "Bob" }, issuedAt: at, deliveredAt: at, deliveredBy: { name: "Dan" } })
    const steps = salesSteps(order("invoiceCreated", [invoice("finalized", { deliveryNotes: [delivered] })]))
    expect(steps.every((s) => s.state === "done")).toBe(true)
    expect(steps.at(-1)).toMatchObject({ key: "delivered", at, by: "Dan" })
  })

  it("tells when and by whom the reached steps were done, and nothing for the pending ones", () => {
    const steps = salesSteps(order("invoiceCreated", [invoice("finalized", { deliveryNotes: [note({ itemVerifier: { name: "Vic" } })] })]))
    expect(steps.find((s) => s.key === "invoiced")).toMatchObject({ at, by: "Ann" })
    expect(steps.find((s) => s.key === "verified")).toMatchObject({ state: "current", at: null, by: "Vic" })
    expect(steps.find((s) => s.key === "issued")).toMatchObject({ state: "pending", at: null, by: null })
  })
})
