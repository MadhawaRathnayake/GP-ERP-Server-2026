import { describe, expect, it } from "vitest"
import { checkAmountRange, checkPeriod, checkRowCount, statusIn } from "../invoice-report.rules.js"
import { MAX_ROWS } from "../invoice-report.schema.js"

describe("invoice report limits", () => {
  it("takes a period of up to a year, leap years included", () => {
    expect(() => checkPeriod("2026-12-01", "2026-12-31")).not.toThrow()
    expect(() => checkPeriod("2027-01-01", "2027-12-31")).not.toThrow()
    expect(() => checkPeriod("2028-01-01", "2028-12-31")).not.toThrow()
    expect(() => checkPeriod("2026-12-21", "2026-12-21")).not.toThrow()
  })

  it("refuses a period over a year or backwards", () => {
    expect(() => checkPeriod("2026-01-01", "2027-01-02")).toThrow("one year or less")
    expect(() => checkPeriod("2026-12-31", "2026-12-01")).toThrow("on or before")
  })

  it("refuses more invoices than the report shows", () => {
    expect(() => checkRowCount(MAX_ROWS)).not.toThrow()
    expect(() => checkRowCount(MAX_ROWS + 1)).toThrow("Choose a shorter period")
  })

  it("refuses an amount range whose lowest is above its highest", () => {
    expect(() => checkAmountRange("10000", "50000")).not.toThrow()
    expect(() => checkAmountRange("10000.50", "10000.50")).not.toThrow()
    expect(() => checkAmountRange("10000", undefined)).not.toThrow()
    expect(() => checkAmountRange("50000", "9999.99")).toThrow("at most the highest")
  })
})

describe("invoice report status", () => {
  const start = new Date("2026-12-01T00:00:00Z")
  const end = new Date("2027-01-01T00:00:00Z")
  const range = { gte: start, lt: end }

  it("is finalized, by finalized date, when left out", () => {
    expect(statusIn(undefined, start, end)).toEqual({ status: "finalized", finalizedAt: range })
    expect(statusIn("cancelledAfterFinalized", start, end)).toEqual({ status: "cancelledAfterFinalized", finalizedAt: range })
  })

  it("dates an invoice never finalized by its created date", () => {
    expect(statusIn("draft", start, end)).toEqual({ status: "draft", finalizedAt: null, createdAt: range })
    expect(statusIn("cancelled", start, end)).toEqual({ status: "cancelled", finalizedAt: null, createdAt: range })
  })

  it("takes every status, each by its own date, for all", () => {
    expect(statusIn("all", start, end)).toEqual({ OR: [{ finalizedAt: range }, { finalizedAt: null, createdAt: range }] })
  })
})
