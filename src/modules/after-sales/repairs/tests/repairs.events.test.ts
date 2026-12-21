import { describe, expect, it } from "vitest"
import { parseRepairChange } from "../repairs.events.js"

// notify_document_change() sends NEW."id"::text (migration 20261207130000_repairs).
describe("parseRepairChange", () => {
  it("reads the trigger's payload", () => {
    expect(parseRepairChange("2604")).toBe(2604)
  })

  it.each([
    ["empty", ""],
    ["not a number", "RP26DEC01000001"],
    ["zero", "0"],
    ["negative", "-3"],
    ["fractional", "1.5"],
    ["JSON", JSON.stringify({ id: 1 })],
    ["too large", "99999999999999999999"],
  ])("rejects %s", (_, text) => {
    expect(parseRepairChange(text)).toBeNull()
  })
})
