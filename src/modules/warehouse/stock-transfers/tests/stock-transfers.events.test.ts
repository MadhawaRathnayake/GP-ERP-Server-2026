import { describe, expect, it } from "vitest"
import { parseStockTransferChange } from "../stock-transfers.events.js"

// notify_document_change() sends NEW."id"::text (migration 20261204190000_stock_transfers).
describe("parseStockTransferChange", () => {
  it("reads the trigger's payload", () => {
    expect(parseStockTransferChange("28041")).toBe(28041)
  })

  it.each([
    ["empty", ""],
    ["not a number", "ST26DEC01000001"],
    ["zero", "0"],
    ["negative", "-3"],
    ["fractional", "1.5"],
    ["JSON", JSON.stringify({ id: 1 })],
    ["too large", "99999999999999999999"],
  ])("rejects %s", (_, text) => {
    expect(parseStockTransferChange(text)).toBeNull()
  })
})
