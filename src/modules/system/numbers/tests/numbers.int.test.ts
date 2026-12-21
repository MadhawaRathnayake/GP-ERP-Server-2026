import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { db } from "#core/db.js"
import { TEST_PREFIX, mainBranchId } from "#test/helpers.js"
import { isDraftNumber, nextDocumentNumber } from "../numbers.service.js"

// next_document_number() is called with the test type ZZ and days in 2001, so no real document's counter moves.
const TYPE = "ZZ"
let main: number // branch 01
let other: { id: number; code: string }

const next = async (day: string, branchId: number, draft = false) => {
  const [row] = await db.$queryRaw<{ number: string | null }[]>`
    SELECT next_document_number(${TYPE}, ${day}::date, ${branchId}, ${draft}) AS number`
  return row?.number
}

class RolledBack extends Error {}

beforeAll(async () => {
  main = await mainBranchId()
  const highest = await db.branch.findFirstOrThrow({ orderBy: { code: "desc" }, select: { code: true } })
  const code = String(Number(highest.code) + 1).padStart(2, "0")
  other = await db.branch.create({ data: { code, name: `${TEST_PREFIX}numbers-${Date.now()}` }, select: { id: true, code: true } })
})

afterAll(async () => {
  await db.numberSequence.deleteMany({ where: { code: { startsWith: TYPE } } })
  await db.branch.delete({ where: { id: other.id } })
})

describe("next_document_number", () => {
  it("gives type, year, month, branch code and a six-digit counter", async () => {
    expect(await next("2001-01-15", main)).toBe("ZZ01JAN01000001")
    expect(await next("2001-01-20", main)).toBe("ZZ01JAN01000002")
  })

  it("counts each branch on its own", async () => {
    expect(await next("2001-01-15", other.id)).toBe(`ZZ01JAN${other.code}000001`)
    expect(await next("2001-01-15", main)).toBe("ZZ01JAN01000003")
  })

  it("counts drafts on their own, ending in -draft", async () => {
    const draft = await next("2001-01-15", main, true)
    expect(draft).toBe("ZZ01JAN01000001-draft")
    expect(isDraftNumber(draft!)).toBe(true)
    expect(await next("2001-01-15", main)).toBe("ZZ01JAN01000004")
  })

  it("restarts every month", async () => {
    expect(await next("2001-02-01", main)).toBe("ZZ01FEB01000001")
  })

  it("gives no number for a branch that doesn't exist", async () => {
    expect(await next("2001-01-15", -1)).toBeNull()
  })

  it("gives a number back when its transaction rolls back", async () => {
    await expect(
      db.$transaction(async (tx) => {
        const [row] = await tx.$queryRaw<{ number: string }[]>`SELECT next_document_number(${TYPE}, '2001-03-01'::date, ${main}, false) AS number`
        expect(row?.number).toBe("ZZ01MAR01000001")
        throw new RolledBack()
      }),
    ).rejects.toBeInstanceOf(RolledBack)
    expect(await next("2001-03-01", main)).toBe("ZZ01MAR01000001")
  })
})

describe("nextDocumentNumber", () => {
  // Rolled back, so the real quotation counter keeps no gap.
  it("numbers for today, in the company timezone", async () => {
    await expect(
      db.$transaction(async (tx) => {
        expect(await nextDocumentNumber(tx, "QT", main)).toMatch(/^QT\d{2}[A-Z]{3}01\d{6}$/)
        throw new RolledBack()
      }),
    ).rejects.toBeInstanceOf(RolledBack)
  })
})
