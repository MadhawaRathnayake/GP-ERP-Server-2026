import { describe, expect, it } from "vitest"
import { db } from "#core/db.js"
import { unsafeWhere } from "./refuse-unsafe-deletes.js"

describe("deletes in integration tests", () => {
  it("are refused with an empty filter or an undefined value in it", () => {
    expect(unsafeWhere(undefined)).toBe(true)
    expect(unsafeWhere({})).toBe(true)
    expect(unsafeWhere({ invoice: { customerId: undefined } })).toBe(true)
    expect(unsafeWhere({ id: { in: [1, undefined] } })).toBe(true)
    expect(unsafeWhere({ id: { in: [] } })).toBe(false)
    expect(unsafeWhere({ name: "x", children: { none: {} } })).toBe(false)
    expect(unsafeWhere({ createdAt: { lt: new Date() }, name: "x" })).toBe(false)
  })

  it("are refused by the database client every test uses", async () => {
    // Even unguarded, `id in []` matches nothing: this can't delete anything.
    await expect(db.category.deleteMany({ where: { id: { in: [] }, name: undefined } })).rejects.toThrow(/Refused/)
  })
})
