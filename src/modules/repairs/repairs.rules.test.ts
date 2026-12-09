import { describe, expect, it } from "vitest"
import { Prisma } from "#generated/prisma/client.js"
import { createRepairBody, updateRepairBody } from "./repairs.schema.js"
import { allows, makesFree, missingSerials, partChanges, picksToRelease } from "./repairs.rules.js"

const part = (productId: string, quantity: number, warehouseId = 2) => ({ productId, warehouseId, quantity })

describe("allows", () => {
  it("edits, scans and completes only a repair in progress", () => {
    for (const action of ["edit", "scan", "complete"] as const) {
      expect(allows(action, "inProgress")).toBe(true)
      expect(allows(action, "completed")).toBe(false)
      expect(allows(action, "cancelled")).toBe(false)
    }
  })

  it("reopens only a completed repair", () => {
    expect(allows("reopen", "completed")).toBe(true)
    expect(allows("reopen", "inProgress")).toBe(false)
    expect(allows("reopen", "cancelled")).toBe(false)
  })

  it("changes nothing on an issued repair: its invoice is cancelled first", () => {
    for (const action of ["edit", "scan", "complete", "reopen"] as const) expect(allows(action, "issued")).toBe(false)
  })
})

describe("makesFree (REPAIRS.NO_CHARGE, D27)", () => {
  const d = (value: number) => new Prisma.Decimal(value)

  it("is a 0 charge saved on a non-GP repair", () => {
    expect(makesFree(true, null, d(0))).toBe(true)
    expect(makesFree(true, d(1500), d(0))).toBe(true)
  })

  it("isn't a charge above 0, a charge left out or cleared, or a GP repair", () => {
    expect(makesFree(true, null, d(1500))).toBe(false)
    expect(makesFree(true, d(1500), undefined)).toBe(false)
    expect(makesFree(true, d(1500), null)).toBe(false)
    expect(makesFree(false, d(1500), d(0))).toBe(false)
  })

  it("isn't keeping a charge that is already 0", () => {
    expect(makesFree(true, d(0), d(0))).toBe(false)
  })
})

describe("partChanges", () => {
  it("holds every part of a new repair", () => {
    expect(partChanges([], [part("A", 2), part("B", 1)])).toEqual({ hold: [{ productId: "A", quantity: 2 }, { productId: "B", quantity: 1 }], release: [] })
  })

  it("holds what is added or increased and gives back what is taken off or decreased", () => {
    const { hold, release } = partChanges([part("A", 2), part("B", 3), part("C", 1)], [part("A", 5), part("B", 1), part("D", 4)])
    expect(hold).toEqual([
      { productId: "A", quantity: 3 },
      { productId: "D", quantity: 4 },
    ])
    expect(release).toEqual([
      { productId: "B", quantity: 2 },
      { productId: "C", quantity: 1 },
    ])
  })

  it("moves no stock when only the warehouse changes", () => {
    expect(partChanges([part("A", 2, 1)], [part("A", 2, 2)])).toEqual({ hold: [], release: [] })
  })
})

describe("picksToRelease", () => {
  const pick = (productId: string, warehouseId: number | null = 2) => ({ productId, warehouseId })

  it("keeps units that still fit their part", () => {
    expect(picksToRelease([part("A", 2)], [pick("A"), pick("A")])).toEqual([])
  })

  it("takes off the units of a part that is gone, moved to another warehouse or has fewer units", () => {
    expect(picksToRelease([part("B", 1, 1), part("C", 1)], [pick("A"), pick("B"), pick("C"), pick("C")])).toEqual(["A", "B", "C"])
  })
})

describe("missingSerials", () => {
  const serial = (productId: string, quantity: number) => ({ productId, quantity, product: { sku: `SKU-${productId}`, trackingType: "serial" } })
  const counted = (productId: string, quantity: number) => ({ productId, quantity, product: { sku: `SKU-${productId}`, trackingType: "quantity" } })

  it("needs a unit for every unit of a serial-tracked part only", () => {
    expect(missingSerials([serial("A", 2), counted("B", 5)], [{ productId: "A" }, { productId: "A" }])).toEqual([])
    expect(missingSerials([serial("A", 2), serial("C", 1)], [{ productId: "A" }])).toEqual([
      { sku: "SKU-A", quantity: 2, scanned: 1 },
      { sku: "SKU-C", quantity: 1, scanned: 0 },
    ])
  })
})

describe("createRepairBody", () => {
  const body = { repairReceivedNoteId: 1, technicianId: "USER00001" }

  it("takes a repair with only a note and a technician", () => {
    expect(createRepairBody.parse(body)).toMatchObject({ errorDescription: null, repairTypes: [], serviceCharge: null, parts: [] })
  })

  it("refuses the same product twice, a negative charge and more than 2 decimals", () => {
    expect(createRepairBody.safeParse({ ...body, parts: [part("PROD000001", 1), part("PROD000001", 2)] }).success).toBe(false)
    expect(createRepairBody.safeParse({ ...body, serviceCharge: -1 }).success).toBe(false)
    expect(createRepairBody.safeParse({ ...body, serviceCharge: 10.005 }).success).toBe(false)
    expect(createRepairBody.safeParse({ ...body, serviceCharge: 1500.5 }).success).toBe(true)
  })

  it("refuses the same type of repair twice, ignoring case", () => {
    expect(createRepairBody.safeParse({ ...body, repairTypes: ["Fan damage", "fan damage"] }).success).toBe(false)
  })

  it("doesn't reset left-out fields on an update", () => {
    expect(updateRepairBody.parse({ serviceCharge: 0 })).toEqual({ serviceCharge: expect.anything() })
  })
})
