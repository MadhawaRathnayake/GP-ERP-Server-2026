import { describe, expect, it } from "vitest"
import { allows, customerProblems, OPEN_STATUSES, type CustomerFields } from "./troubleshoots.rules.js"

const gp: CustomerFields = {
  isNonGp: false,
  customerId: "CUST000001",
  customerName: null,
  customerPhone: null,
  customerEmail: null,
  oldInvoiceId: 1,
  serialNumber: "SN1",
}
const nonGp: CustomerFields = {
  isNonGp: true,
  customerId: null,
  customerName: "Saman",
  customerPhone: "0771234567",
  customerEmail: null,
  oldInvoiceId: null,
  serialNumber: null,
}

describe("allows", () => {
  it.each([
    ["edit", "inProgress", true],
    ["edit", "replacementConfirmed", true],
    ["edit", "emailSent", false],
    ["confirmReplacement", "inProgress", true],
    ["confirmReplacement", "replacementConfirmed", false],
    ["sendEmail", "inProgress", false],
    ["sendEmail", "replacementConfirmed", true],
    ["sendEmail", "emailSent", true],
    ["setFee", "emailSent", true],
    ["setFee", "issued", false],
    ["cancel", "emailSent", true],
    ["cancel", "issued", false],
    ["cancel", "cancelled", false],
    ["delete", "inProgress", true],
    ["delete", "replacementConfirmed", false],
  ] as const)("%s while %s: %s", (action, status, allowed) => {
    expect(allows(action, status)).toBe(allowed)
  })

  it("keeps issued and cancelled claims closed", () => {
    expect(OPEN_STATUSES).not.toContain("issued")
    expect(OPEN_STATUSES).not.toContain("cancelled")
  })
})

describe("customerProblems", () => {
  it("accepts a GP unit with a picked customer and its serial", () => {
    expect(customerProblems(gp)).toEqual({})
  })

  it("accepts a non-GP unit with a typed name and phone", () => {
    expect(customerProblems(nonGp)).toEqual({})
  })

  it("needs a GP unit's customer and serial, and nothing typed", () => {
    expect(customerProblems({ ...gp, customerId: null, serialNumber: null, customerEmail: "a@b.lk" })).toEqual({
      customerId: "Pick the customer",
      serialNumber: "Type the faulty unit's serial number",
      customerEmail: "A GP unit's customer is picked from the customers, not typed",
    })
  })

  it("needs a non-GP unit's name and phone, and no customer or GP invoice", () => {
    expect(Object.keys(customerProblems({ ...nonGp, customerId: "CUST000001", customerName: null, customerPhone: null, oldInvoiceId: 3 })).sort()).toEqual([
      "customerId",
      "customerName",
      "customerPhone",
      "oldInvoiceId",
    ])
  })
})
