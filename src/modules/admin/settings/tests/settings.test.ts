import { describe, expect, it } from "vitest"
import { updateSettingsBody } from "../settings.schema.js"

describe("updateSettingsBody", () => {
  it("accepts valid codes and normalises case", () => {
    expect(updateSettingsBody.parse({ currency: "lkr", country: "lka", timezone: "Asia/Colombo" })).toEqual({
      currency: "LKR",
      country: "LKA",
      timezone: "Asia/Colombo",
    })
  })

  it("accepts a partial update", () => {
    expect(updateSettingsBody.parse({ timezone: "UTC" })).toEqual({ timezone: "UTC" })
  })

  it.each([0, 7.5, 18, 100])("accepts a VAT rate of %d", (vatRate) => {
    expect(updateSettingsBody.parse({ vatRate })).toEqual({ vatRate })
  })

  it("normalises the after-sales CC addresses", () => {
    expect(updateSettingsBody.parse({ afterSalesEmailCc: [" Accounts@Example.com "] })).toEqual({ afterSalesEmailCc: ["accounts@example.com"] })
  })

  it.each([
    [{ afterSalesEmailCc: ["not an email"] }],
    [{ afterSalesEmailCc: ["a@example.com", "A@example.com"] }],
    [{ currency: "XYZ1" }],
    [{ currency: "ABC" }],
    [{ country: "XXX" }],
    [{ country: "LK" }],
    [{ timezone: "Mars/Olympus" }],
    [{ vatRate: -1 }],
    [{ vatRate: 101 }],
    [{ vatRate: 18.125 }],
    [{ vatRate: "18" }],
    [{}],
  ])("rejects %j", (body) => {
    expect(updateSettingsBody.safeParse(body).success).toBe(false)
  })
})
