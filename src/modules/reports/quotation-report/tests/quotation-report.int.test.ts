import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { App } from "#app.js"
import { startApp } from "#test/helpers.js"
import { quotationReport } from "../quotation-report.service.js"

// Reads the database's own quotations and changes nothing.

let app: App

beforeAll(async () => {
  app = await startApp()
})

afterAll(async () => {
  await app.close()
})

describe("quotation report", () => {
  it("totals and status counts match its rows", async () => {
    const report = await quotationReport({ from: "2026-12-01", to: "2026-12-31" })
    const cents = report.rows.reduce((sum, row) => sum + Math.round(row.grandTotal.toNumber() * 100), 0)
    expect(report.totals.quotations).toBe(report.rows.length)
    expect(Math.round(report.totals.total.toNumber() * 100)).toBe(cents)
    expect(report.statuses.reduce((sum, group) => sum + group.quotations, 0)).toBe(report.rows.length)
  })

  it("only one status when asked", async () => {
    const report = await quotationReport({ from: "2026-12-01", to: "2026-12-31", status: "cancelled" })
    expect(report.rows.every((row) => row.status === "cancelled")).toBe(true)
  })

  it("only one branch when asked", async () => {
    const all = await quotationReport({ from: "2026-12-01", to: "2026-12-31" })
    const branchId = all.rows[0]?.branchId
    if (branchId === undefined) return
    const one = await quotationReport({ from: "2026-12-01", to: "2026-12-31", branch: branchId })
    expect(one.rows.every((row) => row.branchId === branchId)).toBe(true)
  })

  it("refuses a period over a year", async () => {
    await expect(quotationReport({ from: "2025-01-01", to: "2026-12-31" })).rejects.toThrow("one year or less")
  })
})
