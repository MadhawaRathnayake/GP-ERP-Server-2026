import { describe, expect, it } from "vitest"
import { addSerialsBody, deliveryBody, reasonBody } from "../goods-received-notes.schema.js"

const base = { warehouseId: 1 }
const line = (productId: string, quantity = 1, more: object = {}) => ({ productId, quantity, ...more })

describe("deliveryBody", () => {
  it("defaults to no supplier invoice, no remarks and no date (today)", () => {
    const body = deliveryBody.parse({ ...base, items: [line("PROD000001"), line("PROD000002", 0)] })
    expect(body).toMatchObject({ supplierInvoiceNumber: null, remarks: null, items: [{ remarks: null }, { remarks: null, quantity: 0 }] })
    expect(body.receivedDate).toBeUndefined()
  })

  it("takes a date and an excess reason", () => {
    expect(
      deliveryBody.parse({ warehouseId: 2, receivedDate: "2026-12-01", items: [line("PROD000001", 5, { excessReason: " Free units " })] }),
    ).toMatchObject({ warehouseId: 2, receivedDate: new Date("2026-12-01T00:00:00.000Z"), items: [{ excessReason: "Free units" }] })
  })

  it.each([
    ["no lines", { ...base, items: [] }],
    ["nothing received", { ...base, items: [line("PROD000001", 0), line("PROD000002", 0)] }],
    ["a product twice", { ...base, items: [line("PROD000001"), line("PROD000001")] }],
    ["a negative quantity", { ...base, items: [line("PROD000001", -1)] }],
    ["a part of a unit", { ...base, items: [line("PROD000001", 1.5)] }],
    ["no warehouse", { items: [line("PROD000001")] }],
    ["a blank supplier invoice number", { ...base, supplierInvoiceNumber: " ", items: [line("PROD000001")] }],
    ["a blank excess reason", { ...base, items: [line("PROD000001", 1, { excessReason: " " })] }],
  ])("rejects %s", (_, body) => {
    expect(deliveryBody.safeParse(body).success).toBe(false)
  })
})

describe("reasonBody", () => {
  it("needs a reason", () => {
    expect(reasonBody.safeParse({ reason: " " }).success).toBe(false)
    expect(reasonBody.parse({ reason: " Supplier stopped the line " })).toEqual({ reason: "Supplier stopped the line" })
  })
})

describe("addSerialsBody", () => {
  it("takes units as scanned", () => {
    expect(addSerialsBody.parse({ warehouseId: 1, productId: "PROD000001", units: [{ serialNumber: " SN-1 " }] })).toEqual({
      warehouseId: 1,
      productId: "PROD000001",
      units: [{ serialNumber: "SN-1", palletNumber: null, accessories: [] }],
    })
  })

  it("needs at least one unit", () => {
    expect(addSerialsBody.safeParse({ warehouseId: 1, productId: "PROD000001", units: [] }).success).toBe(false)
  })

  it("needs the warehouse", () => {
    expect(addSerialsBody.safeParse({ productId: "PROD000001", units: [{ serialNumber: "SN-1" }] }).success).toBe(false)
  })
})
