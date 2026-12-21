import { describe, expect, it } from "vitest"
import { parseTroubleshootChange } from "../troubleshoots.events.js"

// notify_document_change() sends NEW."id"::text (migration 20261208130000_troubleshoots).
describe("parseTroubleshootChange", () => {
  it("reads the trigger's payload", () => {
    expect(parseTroubleshootChange("2604")).toBe(2604)
  })

  it.each([
    ["empty", ""],
    ["not a number", "TS26DEC01000001"],
    ["zero", "0"],
    ["negative", "-3"],
    ["fractional", "1.5"],
    ["JSON", JSON.stringify({ id: 1 })],
    ["too large", "99999999999999999999"],
  ])("rejects %s", (_, text) => {
    expect(parseTroubleshootChange(text)).toBeNull()
  })
})
