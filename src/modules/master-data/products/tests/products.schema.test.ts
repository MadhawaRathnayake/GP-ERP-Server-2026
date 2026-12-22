import { describe, expect, it } from "vitest"
import { stockChangeOf } from "../products.rules.js"
import { createProductBody, stockAdjustmentBody, stockAdjustmentChange, updateProductBody } from "../products.schema.js"

const required = { sku: "A", title: "A", categoryId: "CAT0001", warrantyMonths: 12, trackingType: "quantity" }

describe("product bodies", () => {
  it("fills defaults on create", () => {
    const body = createProductBody.parse(required)
    expect(body).toMatchObject({ description: null, additionalInfo: null })
    expect(body.price.toNumber()).toBe(0)
    expect(body.cost.toNumber()).toBe(0)
  })

  it("rejects a negative price", () => {
    expect(createProductBody.safeParse({ ...required, price: -1 }).success).toBe(false)
  })

  it("doesn't take stock: it changes through documents and stock adjustments only", () => {
    expect(createProductBody.parse({ ...required, stockAvailable: 5 })).not.toHaveProperty("stockAvailable")
    expect(updateProductBody.parse({ stockAvailable: 5 })).toEqual({})
  })

  it("leaves fields that a PATCH doesn't send untouched", () => {
    expect(updateProductBody.parse({ title: "Renamed" })).toEqual({ title: "Renamed" })
  })
})

describe("stock adjustment body", () => {
  it("takes a signed whole quantity and a reason", () => {
    expect(stockAdjustmentBody.parse({ warehouseId: 1, quantity: -3, reason: " Count " })).toEqual({ warehouseId: 1, quantity: -3, reason: "Count" })
  })

  it("takes units with trimmed serials, default pallet and accessories", () => {
    expect(stockAdjustmentBody.parse({ warehouseId: 1, reason: "Count", add: [{ serialNumber: " ab-12 " }] })).toEqual({
      warehouseId: 1,
      reason: "Count",
      add: [{ serialNumber: "ab-12", palletNumber: null, accessories: [] }],
    })
  })

  it.each([
    ["no warehouse", { quantity: 1, reason: "Count" }],
    ["0", { warehouseId: 1, quantity: 0, reason: "Count" }],
    ["a fraction", { quantity: 1.5, reason: "Count" }],
    ["no reason", { quantity: 1, reason: " " }],
    ["nothing to change", { reason: "Count" }],
    ["two changes at once", { reason: "Count", quantity: 1, remove: [1] }],
    ["a blank serial", { reason: "Count", add: [{ serialNumber: " " }] }],
  ])("rejects %s", (_, body) => {
    expect(stockAdjustmentBody.safeParse(body).success).toBe(false)
  })
})

describe("stock adjustment change", () => {
  it("is what an adjustment keeps: exactly one change, without warehouse or reason", () => {
    expect(stockAdjustmentChange.parse({ quantity: 2 })).toEqual({ quantity: 2 })
    expect(stockAdjustmentChange.safeParse({ quantity: 2, remove: [1] }).success).toBe(false)
    expect(stockAdjustmentChange.safeParse({}).success).toBe(false)
  })
})

describe("stock change of an adjustment", () => {
  it("is the signed quantity, units added, units removed, or nothing for registered serials", () => {
    expect(stockChangeOf({ quantity: -3 })).toBe(-3)
    expect(stockChangeOf({ add: [{ serialNumber: "A", palletNumber: null, accessories: [] }] })).toBe(1)
    expect(stockChangeOf({ remove: [1, 2] })).toBe(-2)
    expect(stockChangeOf({ register: [{ serialNumber: "A", palletNumber: null, accessories: [] }] })).toBe(0)
  })
})
