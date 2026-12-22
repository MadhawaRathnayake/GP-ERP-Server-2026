import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { App } from "#app.js"
import { startApp } from "#test/helpers.js"
import { itemReport } from "../item-report.service.js"

// Reads the database's own invoice lines and changes nothing.

let app: App

beforeAll(async () => {
  app = await startApp()
})

afterAll(async () => {
  await app.close()
})

describe("item report", () => {
  it("totals match its rows", async () => {
    const report = await itemReport({ from: "2026-12-01", to: "2026-12-31" })
    const cents = report.rows.reduce((sum, row) => sum + Math.round(row.lineTotal.toNumber() * 100), 0)
    const quantity = report.rows.reduce((sum, row) => sum + row.quantity, 0)
    expect(report.totals.lines).toBe(report.rows.length)
    expect(report.totals.quantity).toBe(quantity)
    expect(Math.round(report.totals.total.toNumber() * 100)).toBe(cents)
  })

  it("only one kind when asked", async () => {
    const report = await itemReport({ from: "2026-12-01", to: "2026-12-31", type: "sales" })
    expect(report.rows.every((row) => row.type === "sales")).toBe(true)
  })

  it("refuses a period over a year", async () => {
    await expect(itemReport({ from: "2025-01-01", to: "2026-12-31" })).rejects.toThrow("one year or less")
  })

  it("only amounts in the range when asked", async () => {
    const report = await itemReport({ from: "2026-12-01", to: "2026-12-31", minAmount: "1000", maxAmount: "50000" })
    expect(report.rows.every((row) => row.lineTotal.gte(1000) && row.lineTotal.lte(50000))).toBe(true)
  })
})
