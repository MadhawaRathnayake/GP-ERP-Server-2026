import { describe, expect, it } from "vitest"
import { Prisma } from "#generated/prisma/client.js"
import { averagePerDay, checkMonth, daysOf, monthsUpTo, percentChange, percentOf } from "../sales-summary.rules.js"
import { salesSummaryQuery } from "../sales-summary.schema.js"

const d = (amount: string) => new Prisma.Decimal(amount)

describe("sales summary query", () => {
  it("is sales of every branch when left out", () => {
    expect(salesSummaryQuery.parse({})).toEqual({ types: ["sales"] })
  })

  it("takes any mix of kinds, each once", () => {
    expect(salesSummaryQuery.parse({ types: "sales,warranty,sales" }).types).toEqual(["sales", "warranty"])
  })

  it("refuses an unknown kind, no kind and a bad month", () => {
    expect(salesSummaryQuery.safeParse({ types: "sales,rent" }).success).toBe(false)
    expect(salesSummaryQuery.safeParse({ types: "" }).success).toBe(false)
    expect(salesSummaryQuery.safeParse({ month: "2026-13" }).success).toBe(false)
  })
})

describe("sales summary months and days", () => {
  it("refuses a month in the future", () => {
    expect(() => checkMonth("2026-12", "2026-12")).not.toThrow()
    expect(() => checkMonth("2027-01", "2026-12")).toThrow("this month or an earlier one")
  })

  it("goes back across a year", () => {
    expect(monthsUpTo("2027-02", 4)).toEqual(["2027-02", "2027-01", "2026-12", "2026-11"])
  })

  it("lists every day of a past month, and the current month up to today", () => {
    expect(daysOf("2028-02", "2028-12-01")).toHaveLength(29)
    expect(daysOf("2026-12", "2026-12-04")).toEqual(["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"])
  })
})

describe("sales summary figures", () => {
  it("has no change when the month before had nothing", () => {
    expect(percentChange(d("150"), d("100"))).toBe("50.0")
    expect(percentChange(d("50"), d("100"))).toBe("-50.0")
    expect(percentChange(d("50"), d("0"))).toBeNull()
  })

  it("shares of the month, none of an empty month", () => {
    expect(percentOf(d("1"), d("3"))).toBe("33.3")
    expect(percentOf(d("1"), d("0"))).toBeNull()
  })

  it("averages over the days with sales", () => {
    expect(averagePerDay(d("1000"), 4).toFixed(2)).toBe("250.00")
    expect(averagePerDay(d("1000"), 0).toFixed(2)).toBe("0.00")
  })
})
