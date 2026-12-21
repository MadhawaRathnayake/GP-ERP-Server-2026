import { describe, expect, it } from "vitest"
import { containsPattern, parseOrderSearch } from "../sales-overview.rules.search.js"

describe("parseOrderSearch", () => {
  it("has nothing to search for in an empty box", () => {
    expect(parseOrderSearch(undefined)).toBeNull()
    expect(parseOrderSearch("   ")).toBeNull()
  })

  it("searches plain text as it is, trimmed", () => {
    expect(parseOrderSearch("  Silva Traders ")).toEqual({ text: "Silva Traders", days: null, amount: null })
    expect(parseOrderSearch("GPQ-0000123")).toEqual({ text: "GPQ-0000123", days: null, amount: null })
  })

  it.each([
    ["2026-11-19", "2026-11-19"],
    ["19/11/2026", "2026-11-19"],
    ["19-11-2026", "2026-11-19"],
    ["19.11.2026", "2026-11-19"],
    ["1/2/2026", "2026-02-01"],
    ["19 Nov 2026", "2026-11-19"],
    ["19 november 2026", "2026-11-19"],
    ["Nov 19, 2026", "2026-11-19"],
  ])("reads %s as one day", (input, day) => {
    expect(parseOrderSearch(input)?.days).toEqual({ first: day, last: day })
  })

  it.each([
    ["2026-11", "2026-11-01", "2026-11-30"],
    ["11/2026", "2026-11-01", "2026-11-30"],
    ["Nov 2026", "2026-11-01", "2026-11-30"],
    ["February 2028", "2028-02-01", "2028-02-29"],
  ])("reads %s as a month", (input, first, last) => {
    expect(parseOrderSearch(input)?.days).toEqual({ first, last })
  })

  it.each(["31/02/2026", "2026-13-01", "13/2026", "2026", "Nox 2026", "no 2026"])("doesn't read %s as a date", (input) => {
    expect(parseOrderSearch(input)?.days).toBeNull()
  })

  it.each([
    ["245000", 245000],
    ["245,000.50", 245000.5],
    ["Rs 245,000", 245000],
    ["LKR 245000.00", 245000],
    ["123", 123],
  ])("reads %s as an amount", (input, amount) => {
    expect(parseOrderSearch(input)?.amount).toBe(amount)
  })

  it.each(["GPQ-123", "12.345", "19/11/2026", "Silva"])("doesn't read %s as an amount", (input) => {
    expect(parseOrderSearch(input)?.amount).toBeNull()
  })
})

describe("containsPattern", () => {
  it("matches the text anywhere", () => {
    expect(containsPattern("0123")).toBe("%0123%")
  })

  it("matches LIKE wildcards in the text literally", () => {
    expect(containsPattern("50%_off\\")).toBe("%50\\%\\_off\\\\%")
  })
})
