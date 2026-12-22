import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { App } from "#app.js"
import { startApp } from "#test/helpers.js"
import { invoiceReport } from "../invoice-report.service.js"

// Reads the database's own invoices and changes nothing.

let app: App

beforeAll(async () => {
  app = await startApp()
})

afterAll(async () => {
  await app.close()
})

describe("invoice report", () => {
  it("totals match its rows", async () => {
    const report = await invoiceReport({ from: "2026-12-01", to: "2026-12-31" })
    const cents = report.rows.reduce((sum, row) => sum + Math.round(row.grandTotal.toNumber() * 100), 0)
    expect(report.totals.invoices).toBe(report.rows.length)
    expect(Math.round(report.totals.total.toNumber() * 100)).toBe(cents)
  })

  it("only one branch when asked", async () => {
    const all = await invoiceReport({ from: "2026-12-01", to: "2026-12-31" })
    const branchId = all.rows[0]?.branchId
    if (branchId === undefined) return
    const one = await invoiceReport({ from: "2026-12-01", to: "2026-12-31", branch: branchId })
    expect(one.rows.every((row) => row.branchId === branchId)).toBe(true)
  })

  it("refuses a period over a year", async () => {
    await expect(invoiceReport({ from: "2025-01-01", to: "2026-12-31" })).rejects.toThrow("one year or less")
  })

  it("only amounts in the range when asked", async () => {
    const report = await invoiceReport({ from: "2026-12-01", to: "2026-12-31", minAmount: "1000", maxAmount: "50000" })
    expect(report.rows.every((row) => row.grandTotal.gte(1000) && row.grandTotal.lte(50000))).toBe(true)
  })

  it("only the status asked, and every status for all", async () => {
    const drafts = await invoiceReport({ from: "2026-12-01", to: "2026-12-31", status: "draft" })
    expect(drafts.rows.every((row) => row.status === "draft")).toBe(true)
    expect(drafts.cancelled).toBeNull()
    const finalized = await invoiceReport({ from: "2026-12-01", to: "2026-12-31" })
    const all = await invoiceReport({ from: "2026-12-01", to: "2026-12-31", status: "all" })
    expect(all.totals.invoices).toBeGreaterThanOrEqual(finalized.totals.invoices + drafts.totals.invoices)
  })
})
