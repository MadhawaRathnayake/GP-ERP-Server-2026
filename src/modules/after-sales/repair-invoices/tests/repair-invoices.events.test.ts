import { describe, expect, it } from "vitest"
import { parseRepairInvoiceChange } from "../repair-invoices.events.js"

// notify_document_change() sends NEW."id"::text (migration 20261208090100_repair_invoices).
describe("parseRepairInvoiceChange", () => {
  it("reads the trigger's payload", () => {
    expect(parseRepairInvoiceChange("2604")).toBe(2604)
  })

  it.each([
    ["empty", ""],
    ["not a number", "IN26DEC01000001"],
    ["zero", "0"],
    ["negative", "-3"],
    ["fractional", "1.5"],
    ["JSON", JSON.stringify({ id: 1 })],
    ["too large", "99999999999999999999"],
  ])("rejects %s", (_, text) => {
    expect(parseRepairInvoiceChange(text)).toBeNull()
  })
})
