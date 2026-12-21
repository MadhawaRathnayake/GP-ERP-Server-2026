import { describe, expect, it } from "vitest"
import { ForbiddenError } from "#http/errors.js"
import { assertMayFindInvoices, phoneDigits } from "../invoices.service.find.js"
import { findInvoicesQuery } from "../invoices.schema.js"

describe("phoneDigits", () => {
  it.each([
    ["0771234567", "771234567"],
    ["077 123 4567", "771234567"],
    ["077-1234567", "771234567"],
    ["+94 77 123 4567", "771234567"],
    ["94771234567", "771234567"],
    ["771234567", "771234567"],
    ["123456", "123456"],
  ])("reads %s as %s, which every saved form of the number contains", (text, digits) => {
    expect(phoneDigits(text)).toBe(digits)
  })

  it.each([
    ["a name", "Silva"],
    ["a document number", "IN26DEC01000014"],
    ["too few digits", "07712"],
  ])("isn't a phone number: %s", (_, text) => {
    expect(phoneDigits(text)).toBeNull()
  })
})

describe("assertMayFindInvoices", () => {
  it("lets in anyone who sees invoices or takes items back", () => {
    expect(() => assertMayFindInvoices(["INVOICES.VIEW"])).not.toThrow()
    expect(() => assertMayFindInvoices(["REPAIR_RECEIVED_NOTES.CREATE"])).not.toThrow()
    expect(() => assertMayFindInvoices(["REPAIR_RECEIVED_NOTES.EDIT"])).not.toThrow()
  })

  it("refuses the others", () => {
    expect(() => assertMayFindInvoices(["REPAIR_RECEIVED_NOTES.VIEW", "QUOTATIONS.VIEW"])).toThrow(ForbiddenError)
  })
})

describe("findInvoicesQuery", () => {
  it("needs at least one detail", () => {
    expect(findInvoicesQuery.safeParse({}).success).toBe(false)
    expect(findInvoicesQuery.safeParse({ limit: "5" }).success).toBe(false)
  })

  it("takes an amount as typed from the screen", () => {
    expect(findInvoicesQuery.parse({ amount: " 245,000.50 " }).amount).toBe("245000.50")
    expect(findInvoicesQuery.safeParse({ amount: "Rs. 12" }).success).toBe(false)
  })

  it("needs From on or before To", () => {
    expect(findInvoicesQuery.safeParse({ from: "2026-03-02", to: "2026-03-01" }).success).toBe(false)
    expect(findInvoicesQuery.safeParse({ from: "2026-03-01", to: "2026-03-01" }).success).toBe(true)
  })

  it("needs 3 characters of text", () => {
    expect(findInvoicesQuery.safeParse({ customer: " ab " }).success).toBe(false)
  })
})
