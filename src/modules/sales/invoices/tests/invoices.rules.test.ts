import { describe, expect, it } from "vitest"
import { BadRequestError } from "#http/errors.js"
import { addMonths, assertPayment, cancelledStatusOf, paymentProblems, quantitiesByProduct, sameGoods, stockShortages } from "../invoices.rules.js"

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

describe("assertPayment", () => {
  it.each(["sales", "service"] as const)("refuses a %s invoice with no method, 400 with the field", (type) => {
    let error: unknown
    try {
      assertPayment(type, null, null)
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(BadRequestError)
    expect(error).toMatchObject({
      statusCode: 400,
      code: "BAD_REQUEST",
      message: "Choose the payment method",
      details: { fields: { paymentMethod: "Choose the payment method" } },
    })
  })

  it("lets a warranty invoice go without a method", () => {
    expect(() => assertPayment("warranty", null, null)).not.toThrow()
  })

  it.each(["sales", "service", "warranty"] as const)("takes every method on a %s invoice", (type) => {
    for (const method of ["cash", "credit", "cheque", "bankTransfer"] as const) {
      expect(() => assertPayment(type, method, null)).not.toThrow()
    }
    expect(() => assertPayment(type, "cheque", "123456 - BOC")).not.toThrow()
    expect(() => assertPayment(type, "bankTransfer", "HNB")).not.toThrow()
  })

  it.each(["sales", "service", "warranty"] as const)("refuses details with cash or credit on a %s invoice", (type) => {
    for (const method of ["cash", "credit"] as const) {
      expect(() => assertPayment(type, method, "HNB")).toThrow("Only for a cheque or a bank transfer")
    }
  })

  it("joins every problem into one message", () => {
    expect(() => assertPayment("sales", null, "HNB")).toThrow("Choose the payment method. Only for a cheque or a bank transfer")
    expect(() => assertPayment("warranty", null, "HNB")).toThrow(/^Only for a cheque or a bank transfer$/)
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

describe("cancelledStatusOf", () => {
  it.each([
    ["draft", "cancelled"],
    ["prepared", "cancelledAfterPrepared"],
    ["finalized", "cancelledAfterFinalized"],
  ] as const)("cancels a %s invoice as %s", (status, cancelled) => {
    expect(cancelledStatusOf(status)).toBe(cancelled)
  })
})

describe("sameGoods", () => {
  it("compares products and quantities, however the lines are split or ordered", () => {
    const a = { productId: "A", quantity: 2 }
    const b = { productId: "B", quantity: 1 }
    expect(sameGoods([a, b], [b, { productId: "A", quantity: 1 }, { productId: "A", quantity: 1 }])).toBe(true)
    expect(sameGoods([a, b], [a])).toBe(false)
    expect(sameGoods([a], [{ productId: "A", quantity: 3 }])).toBe(false)
  })
})
