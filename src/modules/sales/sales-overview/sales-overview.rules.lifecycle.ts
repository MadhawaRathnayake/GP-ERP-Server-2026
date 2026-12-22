import type { DeliveryNoteStatus, InvoiceStatus, QuotationStatus, SalesDocumentType } from "#generated/prisma/client.js"

// How far a sales order has got, worked out from its documents on every read (nothing about it is stored):
//   quotation → confirmed (payment or credit) → invoiceDraft → invoicePrepared → invoiced → verified → issued → delivered
// A direct invoice has no quotation steps. Only a sale is prepared (an imported one wasn't). Service orders end at
// invoiced (they get no delivery note), and so does an invoice imported from the old system without one. Statuses
// follow docs/decisions/document-lifecycles.md. Pure: no database.

export const SALES_STEPS = ["quotation", "confirmed", "invoiceDraft", "invoicePrepared", "invoiced", "verified", "issued", "delivered"] as const
export type SalesStepKey = (typeof SALES_STEPS)[number]

/** Where an order is, in one word; the client words it ("Payment confirmed in quotation"). */
export const SALES_STAGES = [
  "quotationCreated",
  "paymentConfirmed",
  "creditConfirmed",
  "quotationCancelled",
  "quotationExpired", // active and untouched for 3 days; still open (quotations.service.expiry.ts)
  "cancelledAfterPayment",
  "cancelledAfterCredit",
  "invoiceCancelled", // before these rules, cancelling an invoice reopened its confirmed quotation for a new one
  "invoiceNotLinked", // imported: the quotation says invoiced, but its old invoice wasn't found
  "invoiceDraft",
  "cancelledAtDraft", // the invoice was cancelled while a draft
  "invoicePrepared",
  "cancelledAtPrepared", // the invoice was cancelled while prepared
  "invoiced",
  "cancelledAfterInvoiced", // the invoice was cancelled after it was finalized
  "deliveryNoteCancelled", // its draft delivery note was cancelled; the invoice waits for a new one
  "deliveryVerified",
  "deliveryIssued",
  "delivered",
] as const
export type SalesStage = (typeof SALES_STAGES)[number]

/** done: passed. current: the step the order is at. stopped: the step it was cancelled at. pending: not reached. */
export type StepState = "done" | "current" | "stopped" | "pending"

export interface SalesStep {
  key: SalesStepKey
  state: StepState
  at: Date | null // when it was reached, where a document records it
  by: string | null // who did it, where a document records it
}

const person = (user: { name: string } | null | undefined) => user?.name ?? null

// The parts of an order's documents the lifecycle reads; Prisma rows with these includes fit as they are.
export interface LifecycleQuotation {
  status: QuotationStatus
  createdAt: Date
  creator: { name: string } | null
  confirmedBy: { name: string } | null
}

export interface LifecycleInvoice {
  id: number
  status: InvoiceStatus
  isImported: boolean
  createdAt: Date
  creator: { name: string } | null
  finalizedAt: Date | null
  finalizer: { name: string } | null
  itemPreparer: { name: string } | null
  deliveryNotes: LifecycleDeliveryNote[] // the latest first; only it is read
}

export interface LifecycleDeliveryNote {
  status: DeliveryNoteStatus
  itemVerifier: { name: string } | null
  oldItemVerifierName: string | null
  issuedAt: Date | null
  itemIssuer: { name: string } | null
  oldItemIssuerName: string | null
  deliveredAt: Date | null
  deliveredBy: { name: string } | null
}

export interface LifecycleOrder<I extends LifecycleInvoice = LifecycleInvoice> {
  type: SalesDocumentType
  quotation: LifecycleQuotation | null
  invoices: I[] // every invoice of the order, cancelled ones included
}

export const isCancelledInvoice = (status: InvoiceStatus) =>
  status === "cancelled" || status === "cancelledAfterPrepared" || status === "cancelledAfterFinalized"

/**
 * The invoice an order shows: the one that isn't cancelled (at most one, index "Invoice_salesOrderId_live_key"), else
 * the latest cancelled one. The overview's SQL (sales-overview.service.query.ts) picks it the same way.
 */
export function currentInvoice<I extends LifecycleInvoice>(invoices: I[]): I | null {
  return invoices.find((i) => !isCancelledInvoice(i.status)) ?? invoices.toSorted((a, b) => b.id - a.id)[0] ?? null
}

/** The delivery note an order shows: the current invoice's latest, unless it is cancelled. */
export function liveDeliveryNote<N extends LifecycleDeliveryNote>(invoice: { deliveryNotes: N[] } | null): N | null {
  const note = invoice?.deliveryNotes[0]
  return note && note.status !== "cancelled" ? note : null
}

export function salesStage(order: LifecycleOrder): SalesStage {
  const invoice = currentInvoice(order.invoices)
  if (invoice && !isCancelledInvoice(invoice.status)) return liveInvoiceStage(invoice)
  // A cancelled invoice never changes its quotation, which stays invoiceCreated (or is cancelled after it): the
  // invoice says where the order stopped. Before these rules, cancelling one reopened the quotation (invoiceCancelled).
  const quotation = order.quotation
  if (!quotation || (invoice && QUOTATION_FINISHED.includes(quotation.status))) return cancelledInvoiceStage(invoice?.status)
  switch (quotation.status) {
    case "active":
      return "quotationCreated"
    case "paymentConfirmed":
      return invoice ? "invoiceCancelled" : "paymentConfirmed"
    case "creditConfirmed":
      return invoice ? "invoiceCancelled" : "creditConfirmed"
    case "cancelled":
      return "quotationCancelled"
    case "expired":
      return "quotationExpired"
    case "cancelledAfterPayment":
      return "cancelledAfterPayment"
    case "cancelledAfterCredit":
      return "cancelledAfterCredit"
    case "invoiceCreated":
    case "cancelledAfterFinalized":
      return "invoiceNotLinked"
  }
}

const QUOTATION_FINISHED: readonly QuotationStatus[] = ["invoiceCreated", "cancelledAfterFinalized"]

function liveInvoiceStage(invoice: LifecycleInvoice): SalesStage {
  if (invoice.status === "draft") return "invoiceDraft"
  if (invoice.status === "prepared") return "invoicePrepared"
  const note = liveDeliveryNote(invoice)
  if (note?.status === "delivered") return "delivered"
  if (note?.status === "issued") return "deliveryIssued"
  if (note && (note.itemVerifier || note.oldItemVerifierName)) return "deliveryVerified"
  if (invoice.deliveryNotes[0]?.status === "cancelled") return "deliveryNoteCancelled"
  return "invoiced"
}

function cancelledInvoiceStage(status: InvoiceStatus | undefined): SalesStage {
  if (status === "cancelled") return "cancelledAtDraft"
  if (status === "cancelledAfterPrepared") return "cancelledAtPrepared"
  return "cancelledAfterInvoiced"
}

// The step each stage has reached, and whether the order stopped there.
const REACHED: Record<SalesStage, { step: SalesStepKey; stopped: boolean }> = {
  quotationCreated: { step: "quotation", stopped: false },
  paymentConfirmed: { step: "confirmed", stopped: false },
  creditConfirmed: { step: "confirmed", stopped: false },
  quotationCancelled: { step: "quotation", stopped: true },
  quotationExpired: { step: "quotation", stopped: false }, // only a mark: it can still be confirmed
  cancelledAfterPayment: { step: "confirmed", stopped: true },
  cancelledAfterCredit: { step: "confirmed", stopped: true },
  invoiceCancelled: { step: "confirmed", stopped: false },
  invoiceNotLinked: { step: "invoiced", stopped: false },
  invoiceDraft: { step: "invoiceDraft", stopped: false },
  cancelledAtDraft: { step: "invoiceDraft", stopped: true },
  invoicePrepared: { step: "invoicePrepared", stopped: false },
  cancelledAtPrepared: { step: "invoicePrepared", stopped: true },
  invoiced: { step: "invoiced", stopped: false },
  cancelledAfterInvoiced: { step: "invoiced", stopped: true },
  deliveryNoteCancelled: { step: "invoiced", stopped: false },
  deliveryVerified: { step: "verified", stopped: false },
  deliveryIssued: { step: "issued", stopped: false },
  delivered: { step: "delivered", stopped: false },
}

/** The steps this order goes through, each with its state, and when and by whom it was reached where that's known. */
export function salesSteps(order: LifecycleOrder, stage: SalesStage = salesStage(order)): SalesStep[] {
  const invoice = currentInvoice(order.invoices)
  const note = liveDeliveryNote(invoice)
  const delivers =
    order.type !== "service" && stage !== "invoiceNotLinked" && !(invoice?.isImported && invoice.deliveryNotes.length === 0)
  const prepares = order.type === "sales" && !invoice?.isImported
  const keys = SALES_STEPS.filter(
    (key) =>
      (order.quotation || (key !== "quotation" && key !== "confirmed")) &&
      (prepares || key !== "invoicePrepared") &&
      (delivers || (key !== "verified" && key !== "issued" && key !== "delivered")),
  )

  const recorded: Record<SalesStepKey, Pick<SalesStep, "at" | "by">> = {
    quotation: { at: order.quotation?.createdAt ?? null, by: person(order.quotation?.creator) },
    confirmed: { at: null, by: person(order.quotation?.confirmedBy) }, // no confirmation date is stored yet
    invoiceDraft: { at: invoice?.createdAt ?? null, by: person(invoice?.creator) },
    invoicePrepared: { at: null, by: person(invoice?.itemPreparer) }, // no date is stored
    invoiced: { at: invoice?.finalizedAt ?? null, by: person(invoice?.finalizer) },
    verified: { at: null, by: person(note?.itemVerifier) ?? note?.oldItemVerifierName ?? null }, // no date is stored
    issued: { at: note?.issuedAt ?? null, by: person(note?.itemIssuer) ?? note?.oldItemIssuerName ?? null },
    delivered: { at: note?.deliveredAt ?? null, by: person(note?.deliveredBy) },
  }

  const { step, stopped } = REACHED[stage]
  return stepStates(keys, step, stopped).map(({ key, state }) =>
    state === "pending" ? { key, state, at: null, by: null } : { key, state, ...recorded[key] },
  )
}

/**
 * Each step's state, from the step an order has reached and whether it stopped there: the steps before it are done; it
 * is current, or stopped, or done when it is the last step. Also used by modules/procurement/purchase-overview.
 */
export function stepStates<K extends string>(keys: readonly K[], reached: K, stopped: boolean): { key: K; state: StepState }[] {
  const reachedIndex = keys.indexOf(reached)
  const finished = reachedIndex === keys.length - 1 && !stopped
  return keys.map((key, index) => ({
    key,
    state: index > reachedIndex ? "pending" : index < reachedIndex || finished ? "done" : stopped ? "stopped" : "current",
  }))
}
