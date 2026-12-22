import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { App } from "#app.js"
import { Prisma } from "#generated/prisma/client.js"
import { invoiceReport } from "#modules/reports/invoice-report/invoice-report.service.js"
import { startApp } from "#test/helpers.js"
import { salesSummary } from "../sales-summary.service.js"

// Reads the database's own invoices and changes nothing.

let app: App

beforeAll(async () => {
  app = await startApp()
})

afterAll(async () => {
  await app.close()
})

const month = { month: "2026-11", from: "2026-11-01", to: "2026-11-30" }

async function soldNet(type: "sales" | "service" | "warranty", branch?: number) {
  const period = { from: month.from, to: month.to, type, branch }
  const [finalized, cancelledSince] = await Promise.all([
    invoiceReport(period),
    invoiceReport({ ...period, status: "cancelledAfterFinalized" }),
  ])
  return finalized.totals.total.minus(finalized.totals.vat).plus(cancelledSince.totals.total).minus(cancelledSince.totals.vat)
}

describe("sales summary", () => {
  it("sales of a month are the invoice report's invoices finalized in it, cancelled since or not, without VAT", async () => {
    const summary = await salesSummary({ month: month.month, types: ["sales"] })
    expect(summary.months[0]!.salesNet).toBe((await soldNet("sales")).toFixed(2))
  })

  it("a month's figure is its sales less what was cancelled in it", async () => {
    const summary = await salesSummary({ month: month.month, types: ["sales", "service", "warranty"] })
    for (const row of summary.months) {
      expect(new Prisma.Decimal(row.salesNet).minus(row.cancelledNet).toFixed(2)).toBe(row.net)
    }
    const days = summary.days.reduce((sum, day) => sum.plus(day.net), new Prisma.Decimal(0))
    expect(days.toFixed(2)).toBe(summary.totals.net)
  })

  it("a later cancel leaves the month it was sold in as it was", async () => {
    const earlier = await salesSummary({ month: month.month, types: ["sales"] })
    const later = await salesSummary({ month: "2026-12", types: ["sales"] })
    expect(later.months[1]).toEqual({ ...earlier.months[0], changePercent: later.months[1]!.changePercent })
  })

  it("adds up the kinds asked for", async () => {
    const all = await salesSummary({ month: month.month, types: ["sales", "service", "warranty"] })
    const each = await Promise.all((["sales", "service", "warranty"] as const).map((type) => salesSummary({ month: month.month, types: [type] })))
    const sum = each.reduce((total, one) => total.plus(one.totals.net), new Prisma.Decimal(0))
    expect(sum.toFixed(2)).toBe(all.totals.net)
  })

  it("only one branch when asked", async () => {
    const report = await invoiceReport({ from: month.from, to: month.to, type: "sales" })
    const branchId = report.rows[0]?.branchId
    if (branchId === undefined) return
    const summary = await salesSummary({ month: month.month, types: ["sales"], branchId })
    expect(summary.months[0]!.salesNet).toBe((await soldNet("sales", branchId)).toFixed(2))
  })

  it("categories add up to the month when every invoice has lines", async () => {
    const summary = await salesSummary({ month: month.month, types: ["sales"] })
    const categories = summary.categories.reduce((sum, row) => sum.plus(row.net), new Prisma.Decimal(0))
    expect(categories.toFixed(2)).toBe(summary.totals.net)
  })

  it("refuses a month in the future", async () => {
    await expect(salesSummary({ month: "2099-01", types: ["sales"] })).rejects.toThrow("earlier one")
  })
})
