import { describe, expect, it } from "vitest"
import { createRepairReceivedNoteBody, updateRepairReceivedNoteBody } from "../repair-received-notes.schema.js"
import { allows, customerProblems, reopenStatus, requesterProblems, type CustomerFields } from "../repair-received-notes.rules.js"

const gp: CustomerFields = {
  isNonGp: false,
  customerId: "CUST000001",
  customerName: null,
  customerPhone: null,
  customerAddress: null,
  customerEmail: null,
  oldInvoiceId: 12,
}
const nonGp: CustomerFields = { ...gp, isNonGp: true, customerId: null, customerName: "Nimal", customerPhone: "0771234567", oldInvoiceId: null }

describe("allows", () => {
  it("edits and confirms only a received note", () => {
    expect(allows("edit", "received")).toBe(true)
    expect(allows("edit", "repairConfirmed")).toBe(false)
    expect(allows("confirm", "received")).toBe(true)
    expect(allows("confirm", "repairConfirmed")).toBe(false)
    expect(allows("confirm", "cancelled")).toBe(false)
  })

  it("makes the repair of a confirmed note only", () => {
    expect(allows("createRepair", "repairConfirmed")).toBe(true)
    expect(allows("createRepair", "received")).toBe(false)
    expect(allows("createRepair", "repairCreated")).toBe(false)
  })

  it("cancels the job at any step before it is issued, but not twice, and reopens only a cancelled one", () => {
    for (const status of ["received", "repairConfirmed", "repairCreated", "repairCompleted"] as const) {
      expect(allows("cancel", status)).toBe(true)
      expect(allows("reopen", status)).toBe(false)
    }
    expect(allows("cancel", "cancelled")).toBe(false)
    expect(allows("reopen", "cancelled")).toBe(true)
  })

  it("changes nothing on an issued job: its invoice is cancelled first", () => {
    for (const action of ["edit", "confirm", "createRepair", "cancel", "reopen"] as const) expect(allows(action, "issued")).toBe(false)
  })
})

describe("reopenStatus", () => {
  it("goes back to the step the job was cancelled at", () => {
    expect(reopenStatus("received", false)).toBe("received")
    expect(reopenStatus("repairConfirmed", true)).toBe("repairConfirmed")
    expect(reopenStatus("repairCreated", true)).toBe("repairCreated")
  })

  it("brings a completed repair back in progress", () => {
    expect(reopenStatus("repairCompleted", true)).toBe("repairCreated")
  })

  it("works out a note cancelled before the history was kept from its confirmation", () => {
    expect(reopenStatus(null, false)).toBe("received")
    expect(reopenStatus(null, true)).toBe("repairConfirmed")
  })
})

describe("customerProblems", () => {
  it("takes a GP item's customer from the customers, with its invoice", () => {
    expect(customerProblems(gp)).toEqual({})
    expect(customerProblems({ ...gp, customerId: null, customerPhone: "0771234567" })).toEqual({
      customerId: "Pick the customer",
      customerPhone: "A GP item's customer is picked from the customers, not typed",
    })
  })

  it("types a non-GP item's customer, at least a name and a phone, and has no GP invoice", () => {
    expect(customerProblems(nonGp)).toEqual({})
    expect(customerProblems({ ...nonGp, customerAddress: "Kandy", customerEmail: "n@example.com" })).toEqual({})
    expect(customerProblems({ ...nonGp, customerId: "CUST000001", customerName: null, customerPhone: null, oldInvoiceId: 12 })).toEqual({
      customerId: "A non-GP item's customer is typed, not picked",
      customerName: "Type the customer's name",
      customerPhone: "Type the customer's phone number",
      oldInvoiceId: "A non-GP item wasn't sold on a Gunda Power invoice",
    })
  })
})

describe("requesterProblems", () => {
  const none = { isNonGp: false, requesterName: null, requesterPhone: null, requesterAddress: null, requesterNote: null }

  it("accepts no requester, or one with a name", () => {
    expect(requesterProblems(none)).toEqual({})
    expect(requesterProblems({ ...none, requesterName: "Kamal", requesterPhone: "0771234567" })).toEqual({})
  })

  it("needs the name when anything else is given", () => {
    expect(Object.keys(requesterProblems({ ...none, requesterPhone: "0771234567" }))).toEqual(["requesterName"])
  })

  it("refuses a requester on a non-GP item", () => {
    expect(Object.keys(requesterProblems({ ...none, isNonGp: true, requesterName: "Kamal" }))).toEqual(["requesterName"])
  })
})

describe("createRepairReceivedNoteBody", () => {
  const body = { customerId: "CUST000001", receivedById: "USER00002", items: [{ model: "Inverter 5kW" }] }

  it("defaults to a GP item received now, with nothing typed", () => {
    expect(createRepairReceivedNoteBody.parse(body)).toEqual({
      ...body,
      isNonGp: false,
      customerName: null,
      customerPhone: null,
      customerAddress: null,
      customerEmail: null,
      requesterName: null,
      requesterPhone: null,
      requesterAddress: null,
      requesterNote: null,
      oldInvoiceId: null,
      initialObservations: null,
      items: [{ productId: null, model: "Inverter 5kW", category: null, serialNumber: null, accessoriesReceived: null }],
    })
  })

  it("puts the customer rules on their fields", () => {
    const result = createRepairReceivedNoteBody.safeParse({ ...body, isNonGp: true })
    expect(result.error?.issues.map((issue) => issue.path.join("."))).toEqual(["customerId", "customerName", "customerPhone"])
  })

  it("needs an item, with a product, a model or a serial (the service checks it is known), and each serial once", () => {
    expect(createRepairReceivedNoteBody.safeParse({ ...body, items: [] }).success).toBe(false)
    expect(createRepairReceivedNoteBody.safeParse({ ...body, items: [{ accessoriesReceived: "Charger" }] }).error?.issues[0]?.path).toEqual(["items", 0, "model"])
    expect(createRepairReceivedNoteBody.safeParse({ ...body, items: [{ serialNumber: "SN1" }] }).success).toBe(true)
    const twice = createRepairReceivedNoteBody.safeParse({ ...body, items: [{ model: "A", serialNumber: "sn1" }, { model: "B", serialNumber: "SN1" }] })
    expect(twice.error?.issues[0]?.message).toBe("Each serial number once")
  })

  it("reads the time received with its offset", () => {
    const parsed = createRepairReceivedNoteBody.parse({ ...body, receivedAt: "2026-12-06T09:30:00+05:30" })
    expect(parsed.receivedAt).toEqual(new Date("2026-12-06T04:00:00.000Z"))
    expect(createRepairReceivedNoteBody.safeParse({ ...body, receivedAt: "2026-12-06" }).success).toBe(false)
  })
})

describe("updateRepairReceivedNoteBody", () => {
  it("changes only what is sent (no defaults)", () => {
    expect(updateRepairReceivedNoteBody.parse({ initialObservations: "No display" })).toEqual({ initialObservations: "No display" })
  })
})
