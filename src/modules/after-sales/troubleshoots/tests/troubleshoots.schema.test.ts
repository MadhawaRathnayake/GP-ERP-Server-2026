import { describe, expect, it } from "vitest"
import { createTroubleshootBody, setFeeBody } from "../troubleshoots.schema.js"

const report = { installationDate: "2025-01-10", installerName: "Solar Co", country: "Sri Lanka", city: "Colombo" }

describe("createTroubleshootBody", () => {
  it("accepts a GP claim and fills the defaults", () => {
    const body = createTroubleshootBody.parse({ ...report, customerId: "CUST000001", serialNumber: "SN1" })
    expect(body).toMatchObject({ isNonGp: false, distributorName: "Gunda Power (Private) Limited", ledAlarm: false, installerComments: [], displayOn: null })
  })

  it("accepts a non-GP claim with a typed customer and model", () => {
    expect(createTroubleshootBody.safeParse({ ...report, isNonGp: true, customerName: "Saman", customerPhone: "077", model: "X-5K" }).success).toBe(true)
  })

  it.each([
    ["a GP claim without its customer", { serialNumber: "SN1" }],
    ["a GP claim without its serial", { customerId: "CUST000001", model: "X-5K" }],
    ["a non-GP claim without the customer's phone", { isNonGp: true, customerName: "Saman", model: "X-5K" }],
    ["no model at all", { isNonGp: true, customerName: "Saman", customerPhone: "077" }],
    ["more than 5 comments", { customerId: "CUST000001", serialNumber: "SN1", installerComments: ["1", "2", "3", "4", "5", "6"] }],
  ])("refuses %s", (_, fields) => {
    expect(createTroubleshootBody.safeParse({ ...report, ...fields }).success).toBe(false)
  })
})

describe("setFeeBody", () => {
  it("takes a fee or null", () => {
    expect(setFeeBody.parse({ fee: 1500.5 }).fee?.toFixed(2)).toBe("1500.50")
    expect(setFeeBody.parse({ fee: null }).fee).toBeNull()
  })

  it.each([0, -1, 10.005])("refuses %d", (fee) => {
    expect(setFeeBody.safeParse({ fee }).success).toBe(false)
  })
})
