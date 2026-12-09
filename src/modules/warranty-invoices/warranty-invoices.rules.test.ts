import { describe, expect, it } from "vitest"
import { Prisma } from "#generated/prisma/client.js"
import { lineAmounts, serviceTotals } from "#modules/quotations/quotations.amounts.js"
import { canFinalize, changesFee, lineWarranty, warrantyEnd, warrantyInvoiceTotals } from "./warranty-invoices.rules.js"
import { createWarrantyInvoiceBody, updateWarrantyInvoiceBody } from "./warranty-invoices.schema.js"

const d = (value: number | string) => new Prisma.Decimal(value)
const asNumbers = (amounts: object) => Object.fromEntries(Object.entries(amounts).map(([key, value]) => [key, value.toNumber()]))
const vat = d(18)
const replacement = (quantity: number) => lineAmounts({ quantity, unitPrice: d(0), discountType: "none", discountValue: d(0), taxRate: vat })
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`)

// The owner's decisions (after-sales plan D5, D6, 2026-12-09): every claim has an invoice, 0.00 when free; a fee is
// priced as a service charge, with VAT unless it is left off.
describe("warrantyInvoiceTotals", () => {
  it("is 0.00 for a free claim, whatever the replacement lines", () => {
    expect(asNumbers(warrantyInvoiceTotals([replacement(1), replacement(3)], null, vat))).toEqual({
      subtotal: 0,
      discountTotal: 0,
      taxTotal: 0,
      grandTotal: 0,
    })
  })

  it("with a fee, is exactly what a service invoice of the same charge comes to", () => {
    for (const fee of ["1", "1234.57", "2500.50", "99999.99"]) {
      expect(asNumbers(warrantyInvoiceTotals([replacement(1)], d(fee), vat))).toEqual(asNumbers(serviceTotals(d(fee), vat)))
    }
  })

  it("adds no VAT when the rate is 0 (Add VAT unticked)", () => {
    expect(asNumbers(warrantyInvoiceTotals([replacement(1)], d("2500.50"), d(0)))).toEqual({
      subtotal: 2500.5,
      discountTotal: 0,
      taxTotal: 0,
      grandTotal: 2500.5,
    })
  })
})

describe("lineWarranty (D24)", () => {
  const facts = { productMonths: 120, faultyEndsAt: day("2032-03-12"), day: day("2026-12-09") }

  it("rest: no months of its own, while the faulty unit's warranty runs", () => {
    expect(lineWarranty({ choice: "rest" }, facts)).toEqual({ warrantyChoice: "rest", warrantyMonths: 0, warrantyReason: null })
    expect(lineWarranty({ choice: "rest" }, { ...facts, faultyEndsAt: day("2026-12-09") })).toHaveProperty("warrantyChoice", "rest")
  })

  it("rest: refused when the faulty unit's warranty is unknown or has ended", () => {
    expect(lineWarranty({ choice: "rest" }, { ...facts, faultyEndsAt: null })).toHaveProperty("problem")
    expect(lineWarranty({ choice: "rest" }, { ...facts, faultyEndsAt: day("2026-12-08") })).toEqual({
      problem: "The faulty unit's warranty ended on 2026-12-08: pick another",
    })
  })

  it("full: the product's months; refused for a product without a warranty", () => {
    expect(lineWarranty({ choice: "full" }, facts)).toEqual({ warrantyChoice: "full", warrantyMonths: 120, warrantyReason: null })
    expect(lineWarranty({ choice: "full" }, { ...facts, productMonths: 0 })).toHaveProperty("problem")
  })

  it("other: the months typed, with a reason", () => {
    expect(lineWarranty({ choice: "other", months: 24, reason: " Manufacturer's terms " }, facts)).toEqual({
      warrantyChoice: "other",
      warrantyMonths: 24,
      warrantyReason: "Manufacturer's terms",
    })
    expect(lineWarranty({ choice: "other", reason: "Terms" }, facts)).toHaveProperty("problem")
    expect(lineWarranty({ choice: "other", months: 24 }, facts)).toHaveProperty("problem")
    expect(lineWarranty({ choice: "other", months: 24, reason: "  " }, facts)).toHaveProperty("problem")
  })

  it("none: no months, with a reason", () => {
    expect(lineWarranty({ choice: "none", reason: "Out of warranty, paid swap" }, facts)).toEqual({
      warrantyChoice: "none",
      warrantyMonths: 0,
      warrantyReason: "Out of warranty, paid swap",
    })
    expect(lineWarranty({ choice: "none" }, facts)).toHaveProperty("problem")
  })
})

describe("warrantyEnd", () => {
  const issued = day("2026-12-09")

  it("rest ends with the faulty unit's warranty", () => {
    expect(warrantyEnd({ warrantyChoice: "rest", warrantyMonths: 0 }, day("2032-03-12"), issued)).toEqual(day("2032-03-12"))
  })

  it("full and other count their months from the issue", () => {
    expect(warrantyEnd({ warrantyChoice: "full", warrantyMonths: 120 }, null, issued)).toEqual(day("2036-12-09"))
    expect(warrantyEnd({ warrantyChoice: "other", warrantyMonths: 24 }, day("2032-03-12"), issued)).toEqual(day("2028-12-09"))
  })

  it("none has no end", () => {
    expect(warrantyEnd({ warrantyChoice: "none", warrantyMonths: 0 }, day("2032-03-12"), issued)).toBeNull()
  })
})

describe("changesFee (WARRANTY_INVOICES.CHANGE_FEE, D27)", () => {
  it("is no change when the fee and VAT it keeps are sent, or nothing is", () => {
    expect(changesFee(undefined, d(2500), undefined, true)).toBe(false)
    expect(changesFee(d("2500.00"), d(2500), true, true)).toBe(false)
    expect(changesFee(null, null, undefined, true)).toBe(false)
  })

  it("is a change when the fee is another amount, removed, or added", () => {
    expect(changesFee(d(1000), d(2500), undefined, true)).toBe(true)
    expect(changesFee(null, d(2500), undefined, true)).toBe(true)
    expect(changesFee(d(1000), null, undefined, true)).toBe(true)
  })

  it("is a change when VAT is left off or put back on a fee", () => {
    expect(changesFee(undefined, d(2500), false, true)).toBe(true)
    expect(changesFee(undefined, d(2500), true, false)).toBe(true)
  })

  it("isn't a VAT choice on no fee", () => {
    expect(changesFee(undefined, null, false, true)).toBe(false)
  })
})

describe("canFinalize (D26)", () => {
  it("a 0.00 invoice straight from its draft", () => {
    expect(canFinalize("draft", d(0))).toBe(true)
  })

  it("one with a fee only once its payment or credit is confirmed", () => {
    expect(canFinalize("draft", d("2950.59"))).toBe(false)
    expect(canFinalize("paymentConfirmed", d("2950.59"))).toBe(true)
    expect(canFinalize("creditConfirmed", d("2950.59"))).toBe(true)
  })

  it("never one already finalized or cancelled", () => {
    for (const status of ["finalized", "cancelled", "cancelledAfterFinalized"] as const) {
      expect(canFinalize(status, d(0))).toBe(false)
      expect(canFinalize(status, d(10))).toBe(false)
    }
  })
})

describe("createWarrantyInvoiceBody", () => {
  const line = { productId: "PROD000001", quantity: 1, warranty: { choice: "full" } }

  it("adds VAT, keeps the claim's fee and leaves both ticks off by default", () => {
    const body = createWarrantyInvoiceBody.parse({ troubleshootId: 1, lines: [line] })
    expect(body).toMatchObject({ addVat: true, faultyUnitReceived: false, letterReceived: false, paymentMethod: null })
    expect(body.fee).toBeUndefined()
  })

  it("needs a replacement line and a fee above 0", () => {
    expect(createWarrantyInvoiceBody.safeParse({ troubleshootId: 1, lines: [] }).success).toBe(false)
    expect(createWarrantyInvoiceBody.safeParse({ troubleshootId: 1, lines: [line], fee: "0" }).success).toBe(false)
    expect(createWarrantyInvoiceBody.safeParse({ troubleshootId: 1, lines: [line], fee: null }).success).toBe(true)
  })

  it("refuses payment details without a cheque or a transfer", () => {
    expect(createWarrantyInvoiceBody.safeParse({ troubleshootId: 1, lines: [line], paymentMethod: "cash", paymentDetails: "BOC" }).success).toBe(false)
  })

  it("an update changes only what is sent", () => {
    expect(updateWarrantyInvoiceBody.parse({ notes: "Call first" })).toEqual({ notes: "Call first" })
  })
})
