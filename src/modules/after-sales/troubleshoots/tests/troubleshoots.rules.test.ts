import { describe, expect, it } from "vitest"
import { allows, awaitingInvoice, customerProblems, OPEN_STATUSES, statusAfterEmail, type CustomerFields } from "../troubleshoots.rules.js"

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
    ["sendEmail", "invoiced", true],
    ["sendEmail", "issued", true],
    ["sendEmail", "cancelled", false],
    ["createInvoice", "inProgress", false],
    ["createInvoice", "replacementConfirmed", true],
    ["createInvoice", "emailSent", true],
    ["createInvoice", "invoiced", false],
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

// The owner's decision (after-sales plan D28, 2026-12-09): the email is optional, sent any time from Confirm
// Replacement on, and the claim's place in its life doesn't go back because of it.
describe("statusAfterEmail (D28)", () => {
  it("marks a claim waiting for its invoice as emailed", () => {
    expect(statusAfterEmail("replacementConfirmed")).toBe("emailSent")
  })

  it.each(["emailSent", "invoiced", "issued"] as const)("leaves a claim %s as it is", (status) => {
    expect(statusAfterEmail(status)).toBe(status)
  })
})

describe("awaitingInvoice (D28)", () => {
  it("takes an emailed claim back to emailSent", () => {
    expect(awaitingInvoice(new Date("2026-12-09T10:00:00Z"))).toBe("emailSent")
  })

  it("takes a claim never emailed back to replacementConfirmed", () => {
    expect(awaitingInvoice(null)).toBe("replacementConfirmed")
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
