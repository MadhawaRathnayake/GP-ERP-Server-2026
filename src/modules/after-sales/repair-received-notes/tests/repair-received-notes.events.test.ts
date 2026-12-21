import { describe, expect, it } from "vitest"
import { parseRepairReceivedNoteChange } from "../repair-received-notes.events.js"

// notify_document_change() sends NEW."id"::text (migration 20261206090000_repair_received_notes).
describe("parseRepairReceivedNoteChange", () => {
  it("reads the trigger's payload", () => {
    expect(parseRepairReceivedNoteChange("2604")).toBe(2604)
  })

  it.each([
    ["empty", ""],
    ["not a number", "RN26DEC01000001"],
    ["zero", "0"],
    ["negative", "-3"],
    ["fractional", "1.5"],
    ["JSON", JSON.stringify({ id: 1 })],
    ["too large", "99999999999999999999"],
  ])("rejects %s", (_, text) => {
    expect(parseRepairReceivedNoteChange(text)).toBeNull()
  })
})
