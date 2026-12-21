import { describe, expect, it } from "vitest"
import { z } from "zod"
import { parseStockChange } from "../stock.events.js"
import { stockLevel } from "../stock.schema.js"

// The payload notify_stock_change() builds with json_build_object (migration 20261204190000_stock_transfers).
const payload = {
  id: "PROD000001",
  stockAvailable: 2,
  stockCommitted: 2,
  stockInTransit: 0,
  stockOnHand: [
    { warehouseId: 1, onHand: 5, reserved: 2 },
    { warehouseId: 2, onHand: 1, reserved: 0 },
  ],
  stockVersion: 1042,
}

describe("parseStockChange", () => {
  it("reads the trigger's payload and gives it back unchanged when encoded for clients", () => {
    const level = parseStockChange(JSON.stringify(payload))
    expect(level).toEqual({ ...payload, stockVersion: 1042n })
    expect(z.encode(stockLevel, level!)).toEqual(payload)
  })

  it.each([
    ["not JSON", "PROD000001"],
    ["a missing field", JSON.stringify({ ...payload, stockAvailable: undefined })],
    ["a fractional stock", JSON.stringify({ ...payload, stockAvailable: 1.5 })],
    ["a negative version", JSON.stringify({ ...payload, stockVersion: -1 })],
    ["no on hand per warehouse", JSON.stringify({ ...payload, stockOnHand: undefined })],
  ])("rejects %s", (_, text) => {
    expect(parseStockChange(text)).toBeNull()
  })
})
