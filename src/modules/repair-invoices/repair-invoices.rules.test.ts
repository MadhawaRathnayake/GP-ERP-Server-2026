import { describe, expect, it } from "vitest"
import { Prisma } from "#generated/prisma/client.js"
import { lineAmounts, quotationTotals, serviceTotals } from "#modules/quotations/quotations.amounts.js"
import { ALLOWED_FROM, changesPrices, confirmationProblem, partPrices, repairInvoiceTotals } from "./repair-invoices.rules.js"
import { createRepairInvoiceBody, updateRepairInvoiceBody } from "./repair-invoices.schema.js"

const d = (value: number | string) => new Prisma.Decimal(value)
const asNumbers = (amounts: object) => Object.fromEntries(Object.entries(amounts).map(([key, value]) => [key, value.toNumber()]))
const vat = d(18)
const part = (quantity: number, unitPrice: string) => lineAmounts({ quantity, unitPrice: d(unitPrice), discountType: "none", discountValue: d(0), taxRate: vat })

// The owner approved these amounts on 2026-12-08 (after-sales plan D22): the parts priced as sales lines without a
// discount, plus the service charge priced as a service invoice prices it.
describe("repairInvoiceTotals", () => {
  it("without parts, is exactly what a service invoice of the same charge comes to", () => {
    for (const charge of ["0", "1234.57", "2500.50", "99999.99"]) {
      expect(asNumbers(repairInvoiceTotals([], d(charge), vat))).toEqual(asNumbers(serviceTotals(d(charge), vat)))
    }
  })

  it("with no charge, is exactly what the same lines come to on a sales invoice", () => {
    const lines = [part(2, "1234.57"), part(1, "0.03"), part(7, "450")]
    expect(asNumbers(repairInvoiceTotals(lines, d(0), vat))).toEqual(asNumbers(quotationTotals(lines)))
  })

  it("adds the parts and the charge, each rounded as it is shown", () => {
    // Part: 2 × 1234.57 = 2469.14, VAT 444.4452 → 444.45. Charge: 2500.50, VAT 450.09.
    expect(asNumbers(repairInvoiceTotals([part(2, "1234.57")], d("2500.50"), vat))).toEqual({
      subtotal: 4969.64,
      discountTotal: 0,
      taxTotal: 894.54,
      grandTotal: 5864.18,
    })
  })

  it("rounds each part's VAT on its own line, as a sales invoice does", () => {
    // 0.03 × 18% = 0.0054 → 0.01 on each line, so two lines carry 0.02 (one line of 0.06 would carry 0.01).
    expect(repairInvoiceTotals([part(1, "0.03"), part(1, "0.03")], d(0), vat).taxTotal.toNumber()).toBe(0.02)
  })

  it("always comes to the subtotal plus the VAT, with no discount", () => {
    const totals = repairInvoiceTotals([part(3, "333.33"), part(1, "19.99")], d("1500.75"), vat)
    expect(totals.grandTotal.equals(totals.subtotal.add(totals.taxTotal))).toBe(true)
    expect(totals.discountTotal.toNumber()).toBe(0)
  })
})

describe("partPrices", () => {
  const parts = [
    { productId: "PROD000001", price: d(100) },
    { productId: "PROD000002", price: d(250) },
  ]

  it("prices each part from its product when nothing is sent", () => {
    expect(partPrices(parts, [])).toEqual({ prices: [d(100), d(250)] })
  })

  it("takes a price sent, else the one the line had, else the product's", () => {
    const sent = [{ productId: "PROD000002", unitPrice: d(0) }]
    const current = [
      { productId: "PROD000001", unitPrice: d(90) },
      { productId: "PROD000002", unitPrice: d(240) },
    ]
    expect(partPrices(parts, sent, current)).toEqual({ prices: [d(90), d(0)] })
  })

  it("refuses a price for a product that isn't one of the parts", () => {
    expect(partPrices(parts, [{ productId: "PROD000009", unitPrice: d(5) }])).toEqual({
      problem: "Product PROD000009 isn't one of the repair's spare parts",
    })
  })
})

describe("changesPrices (REPAIR_INVOICES.CHANGE_PRICES, D27)", () => {
  const parts = [
    { productId: "PROD000001", price: d(100) },
    { productId: "PROD000002", price: d(250) },
  ]
  const current = [
    { productId: "PROD000001", unitPrice: d(90) },
    { productId: "PROD000002", unitPrice: d(250) },
  ]

  it("is no change when nothing is sent, or the prices and charge it keeps are sent", () => {
    expect(changesPrices(parts, [], [], undefined, d(1500))).toBe(false)
    expect(changesPrices(parts, [{ productId: "PROD000001", unitPrice: d(100) }], [], d(1500), d(1500))).toBe(false)
    expect(changesPrices(parts, [{ productId: "PROD000001", unitPrice: d(90) }], current, d("1500.00"), d(1500))).toBe(false)
  })

  it("is a change when a part gets another price than it keeps (the product's on create, its own on edit)", () => {
    expect(changesPrices(parts, [{ productId: "PROD000002", unitPrice: d(0) }], [], undefined, d(1500))).toBe(true)
    expect(changesPrices(parts, [{ productId: "PROD000001", unitPrice: d(100) }], current, undefined, d(1500))).toBe(true)
  })

  it("is a change when the service charge isn't the one it keeps", () => {
    expect(changesPrices(parts, [], [], d(0), d(1500))).toBe(true)
  })

  it("leaves a price for a product that isn't a part to partPrices' refusal", () => {
    expect(changesPrices(parts, [{ productId: "PROD000009", unitPrice: d(5) }], [], undefined, d(1500))).toBe(false)
  })
})

describe("createRepairInvoiceBody", () => {
  const body = { repairId: 1, paymentMethod: "cash" }

  it("needs the payment method, and details only with a cheque or a bank transfer", () => {
    expect(createRepairInvoiceBody.safeParse({ repairId: 1 }).success).toBe(false)
    expect(createRepairInvoiceBody.safeParse({ ...body, paymentDetails: "BOC 123" }).success).toBe(false)
    expect(createRepairInvoiceBody.safeParse({ ...body, paymentMethod: "cheque", paymentDetails: "BOC 123" }).success).toBe(true)
  })

  it("leaves the customer, due date and charge to the server, and takes no prices by default", () => {
    const parsed = createRepairInvoiceBody.parse(body)
    expect(parsed).toMatchObject({ repairId: 1, prices: [], paymentDetails: null, notes: null })
    expect(parsed.customerId).toBeUndefined()
    expect(parsed.dueDate).toBeUndefined()
    expect(parsed.serviceCharge).toBeUndefined()
  })

  it("refuses a negative amount, more than 2 decimals, and a product priced twice", () => {
    expect(createRepairInvoiceBody.safeParse({ ...body, serviceCharge: 10.55 }).success).toBe(true)
    expect(createRepairInvoiceBody.safeParse({ ...body, serviceCharge: -1 }).success).toBe(false)
    expect(createRepairInvoiceBody.safeParse({ ...body, serviceCharge: 10.555 }).success).toBe(false)
    const price = { productId: "PROD000001", unitPrice: 10 }
    expect(createRepairInvoiceBody.safeParse({ ...body, prices: [price] }).success).toBe(true)
    expect(createRepairInvoiceBody.safeParse({ ...body, prices: [price, price] }).success).toBe(false)
  })
})

describe("updateRepairInvoiceBody", () => {
  it("changes only what is sent", () => {
    expect(updateRepairInvoiceBody.parse({ notes: "Paid in full" })).toEqual({ notes: "Paid in full" })
  })
})

describe("confirmationProblem", () => {
  it("confirms credit only on a Credit invoice", () => {
    expect(confirmationProblem("credit", "credit")).toBeNull()
    expect(confirmationProblem("credit", "cash")).toMatch(/isn't Credit/)
    expect(confirmationProblem("credit", null)).toMatch(/isn't Credit/)
  })

  it("confirms payment on any method but Credit", () => {
    for (const method of ["cash", "cheque", "bankTransfer"] as const) expect(confirmationProblem("payment", method)).toBeNull()
    expect(confirmationProblem("payment", "credit")).toMatch(/confirm credit instead/)
  })
})

describe("ALLOWED_FROM", () => {
  it("goes draft → confirmed → finalized, and undo goes back to draft", () => {
    expect(ALLOWED_FROM.confirm).toEqual(["draft"])
    expect(ALLOWED_FROM.edit).toEqual(["draft"])
    expect(ALLOWED_FROM.finalize).toEqual(["paymentConfirmed", "creditConfirmed"])
    expect(ALLOWED_FROM.undoConfirmation).toEqual(["paymentConfirmed", "creditConfirmed"])
  })

  it("cancels anything not cancelled yet", () => {
    expect(ALLOWED_FROM.cancel).toEqual(["draft", "paymentConfirmed", "creditConfirmed", "finalized"])
  })
})
