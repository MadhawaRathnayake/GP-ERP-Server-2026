import { describe, expect, it } from "vitest"
import { addMonths, paymentProblems, quantitiesByProduct, stockShortages } from "./invoices.rules.js"

describe("paymentProblems", () => {
  it.each(["sales", "service"] as const)("needs a payment method on a %s invoice", (type) => {
    expect(paymentProblems(type, null, null)).toEqual({ paymentMethod: "Choose the payment method" })
    expect(paymentProblems(type, "cash", null)).toEqual({})
  })

  it("lets a warranty invoice go without one", () => {
    expect(paymentProblems("warranty", null, null)).toEqual({})
  })

  it("takes payment details only with a cheque or a bank transfer", () => {
    expect(paymentProblems("sales", "cheque", "123456 - BOC")).toEqual({})
    expect(paymentProblems("sales", "bankTransfer", "HNB")).toEqual({})
    expect(paymentProblems("sales", "cash", "HNB")).toEqual({ paymentDetails: "Only for a cheque or a bank transfer" })
  })
})

describe("stock", () => {
  it("adds up each product's lines, in product id order", () => {
    expect(
      quantitiesByProduct([
        { productId: "PROD000002", quantity: 1 },
        { productId: "PROD000001", quantity: 2 },
        { productId: "PROD000002", quantity: 3 },
      ]),
    ).toEqual([
      { productId: "PROD000001", quantity: 2 },
      { productId: "PROD000002", quantity: 4 },
    ])
  })

  it("lists the products without enough in hand", () => {
    const levels = [
      { id: "PROD000001", sku: "A", stockAvailable: 5 },
      { id: "PROD000002", sku: "B", stockAvailable: 1 },
    ]
    const needs = [
      { productId: "PROD000001", quantity: 5 },
      { productId: "PROD000002", quantity: 2 },
      { productId: "PROD000003", quantity: 1 },
    ]
    expect(stockShortages(needs, levels)).toEqual([
      { productId: "PROD000002", sku: "B", needed: 2, available: 1 },
      { productId: "PROD000003", sku: "PROD000003", needed: 1, available: 0 },
    ])
  })
})

describe("addMonths", () => {
  const day = (text: string) => new Date(`${text}T00:00:00.000Z`)

  it.each([
    ["2026-11-12", 12, "2027-11-12"],
    ["2026-11-12", 60, "2031-11-12"],
    ["2026-01-31", 1, "2026-02-28"],
    ["2028-01-31", 1, "2028-02-29"],
    ["2026-08-31", 18, "2028-02-29"],
  ])("%s + %i months is %s", (from, months, to) => {
    expect(addMonths(day(from), months)).toEqual(day(to))
  })
})
