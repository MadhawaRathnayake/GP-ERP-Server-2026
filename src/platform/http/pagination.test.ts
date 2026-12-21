import { describe, expect, it } from "vitest"
import { z } from "zod"
import { dateOnly } from "./fields.js"
import { documentListLimit, onlySearchesAbove100, searchText, searchWords } from "./pagination.js"

describe("searchWords", () => {
  it("keeps words of at least 3 characters, in order", () => {
    expect(searchWords("  26JUL  de perera ab ")).toEqual(["26JUL", "perera"])
  })

  it("gives no words for empty or missing input", () => {
    expect(searchWords(undefined)).toEqual([])
    expect(searchWords("")).toEqual([])
    expect(searchWords("a bc")).toEqual([])
  })
})

describe("searchText", () => {
  it("trims, and refuses a search with no word of 3 characters", () => {
    expect(searchText.parse("  abc  ")).toBe("abc")
    expect(searchText.safeParse("ab cd").error?.issues[0]?.message).toBe("Type a word of at least 3 characters to search")
  })
})

describe("document list limit", () => {
  const query = z.object({ limit: documentListLimit, q: searchText.optional() }).refine(...onlySearchesAbove100)

  it("defaults to 20 and allows 100 without a search", () => {
    expect(query.parse({})).toEqual({ limit: 20 })
    expect(query.parse({ limit: "100" }).limit).toBe(100)
  })

  it("allows up to 1,000 only with a search", () => {
    expect(query.parse({ limit: "1000", q: "perera" }).limit).toBe(1000)
    const refused = query.safeParse({ limit: "101" })
    expect(refused.error?.issues[0]).toMatchObject({ message: "Only a search (q) may ask for more than 100 rows", path: ["limit"] })
    expect(query.safeParse({ limit: "1001", q: "perera" }).success).toBe(false)
    expect(query.safeParse({ limit: "0" }).success).toBe(false)
  })
})

describe("dateOnly", () => {
  it("decodes a day to UTC midnight and encodes it back", () => {
    const date = dateOnly.parse("2026-11-04")
    expect(date.toISOString()).toBe("2026-11-04T00:00:00.000Z")
    expect(z.encode(dateOnly, date)).toBe("2026-11-04")
  })

  it("refuses a date-time or a bad day", () => {
    expect(dateOnly.safeParse("2026-11-04T10:00:00Z").success).toBe(false)
    expect(dateOnly.safeParse("2026-13-01").success).toBe(false)
  })
})
