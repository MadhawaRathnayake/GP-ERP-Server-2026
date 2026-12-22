import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { App } from "#app.js"
import { db } from "#core/db.js"
import { Prisma, type InvoiceStatus, type SalesDocumentType } from "#generated/prisma/client.js"
import { getSettings } from "#modules/admin/settings/settings.service.js"
import { mainBranchId, startApp } from "#test/helpers.js"
import { RevenueMismatchError, type Amounts, type Revenue, type RevenueFigures } from "../revenue.rules.js"
import { checkInvoiceAmounts, revenue } from "../revenue.service.js"

// Two parts. "Known invoices": invoices made inside a transaction that is always rolled back, in 2099 where no real
// invoice is, so every figure is known to the cent and nothing is left in the database. "Real invoices": reads the
// database's own invoices and changes nothing: revenue() must equal sums the ORM makes on its own, and no real invoice
// may hold amounts that don't add up.

let app: App
let base: { customerId: string; salesManagerId: string; productId: string; branchId: number; claimId: number }

beforeAll(async () => {
  app = await startApp()
  const [customer, user, product, claim] = await Promise.all([
    db.customer.findFirstOrThrow({ select: { id: true } }),
    db.user.findFirstOrThrow({ select: { id: true } }),
    db.product.findFirstOrThrow({ select: { id: true } }),
    // A fee is only ever on a claim's invoice (Invoice_service_charge_check), one live invoice per claim.
    db.troubleshoot.findFirstOrThrow({ where: { invoices: { none: { status: { notIn: ["cancelled", "cancelledAfterFinalized", "cancelledAfterPrepared"] } } } }, select: { id: true } }),
  ])
  base = { customerId: customer.id, salesManagerId: user.id, productId: product.id, branchId: await mainBranchId(), claimId: claim.id }
})

afterAll(async () => {
  await app.close()
})

const d = (value: string) => new Prisma.Decimal(value)
const text = ({ invoices, net, vat, gross }: Amounts) => ({ invoices, net: net.toFixed(2), vat: vat.toFixed(2), gross: gross.toFixed(2) })
const zero = { invoices: 0, net: "0.00", vat: "0.00", gross: "0.00" }

/** The one row a query returns. */
function only<T>(rows: T[]): T {
  const [row] = rows
  if (!row) throw new Error("The query returned no row")
  return row
}

class RolledBack extends Error {}

/** Runs `work` in a transaction that is always rolled back: what it writes is never saved. */
async function rolledBack(work: (tx: Prisma.TransactionClient) => Promise<void>) {
  await db
    .$transaction(
      async (tx) => {
        await work(tx)
        throw new RolledBack()
      },
      { timeout: 60_000 },
    )
    .catch((err: unknown) => {
      if (!(err instanceof RolledBack)) throw err
    })
}

interface Line {
  subtotal: string
  discount?: string
  tax: string
  total?: string // only to make a broken line
}

interface InvoiceSpec {
  type?: SalesDocumentType
  status?: InvoiceStatus
  finalizedAt?: string
  cancelledAt?: string // cancelledAfterFinalized only; its finalized day when left out
  branchId?: number
  isDeleted?: boolean
  charge?: { amount: string; rate: string }
  lines?: Line[]
  // The header is the lines' and charge's sums unless given, to make a broken invoice.
  header?: Partial<Record<"subtotal" | "discountTotal" | "taxTotal" | "grandTotal", string>>
}

let made = 0

/** Saves an invoice with these amounts, as the services would store them (or broken, through `header` or a line's total). */
async function invoice(tx: Prisma.TransactionClient, spec: InvoiceSpec) {
  const type = spec.type ?? "sales"
  const status = spec.status ?? "finalized"
  const lines = spec.lines ?? []
  const sum = (pick: (line: Line) => string) => lines.reduce((total, line) => total.add(d(pick(line))), d("0"))
  const chargeTax = spec.charge ? d(spec.charge.amount).mul(d(spec.charge.rate)).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP) : d("0")
  const subtotal = sum((l) => l.subtotal).add(d(spec.charge?.amount ?? "0"))
  const discountTotal = sum((l) => l.discount ?? "0")
  const taxTotal = sum((l) => l.tax).add(chargeTax)
  const number = `TEST-REV-${Date.now()}-${++made}`
  const finalized = status === "finalized" || status === "cancelledAfterFinalized"
  // A warranty invoice's fee: the claim's invoice, confirmed before it is finalized (Invoice_confirmation_check).
  const claim = type === "warranty" && spec.charge !== undefined
  const branchId = spec.branchId ?? base.branchId
  // A sale belongs to a sales order with one live invoice; only a repair's or claim's invoice, or an imported one, may
  // be another type.
  const salesOrderId = type === "sales" ? (await tx.salesOrder.create({ data: { orderNumber: `${number}-SO`, branchId }, select: { id: true } })).id : null
  const created = await tx.invoice.create({
    data: {
      draftNumber: `${number}-draft`,
      invoiceNumber: finalized ? number : null,
      status,
      type,
      salesOrderId,
      isImported: type !== "sales" && !claim,
      warrantyClaimId: claim ? base.claimId : null,
      confirmedBy: claim ? base.salesManagerId : null,
      confirmedAt: claim ? new Date() : null,
      customerId: base.customerId,
      salesManagerId: base.salesManagerId,
      branchId,
      dueDate: new Date("2099-12-31"),
      finalizedAt: finalized ? new Date(spec.finalizedAt ?? "2099-03-15T06:00:00Z") : null,
      cancelledAt: status === "cancelledAfterFinalized" ? new Date(spec.cancelledAt ?? spec.finalizedAt ?? "2099-03-15T06:00:00Z") : null,
      serviceCharge: spec.charge ? d(spec.charge.amount) : null,
      serviceTaxRate: spec.charge ? d(spec.charge.rate) : null,
      subtotal: d(spec.header?.subtotal ?? subtotal.toFixed(2)),
      discountTotal: d(spec.header?.discountTotal ?? discountTotal.toFixed(2)),
      taxTotal: d(spec.header?.taxTotal ?? taxTotal.toFixed(2)),
      grandTotal: d(spec.header?.grandTotal ?? subtotal.sub(discountTotal).add(taxTotal).toFixed(2)),
      isDeleted: spec.isDeleted ?? false,
      items: {
        create: lines.map((line, index) => {
          const lineSubtotal = d(line.subtotal)
          const discount = d(line.discount ?? "0")
          return {
            lineNo: index + 1,
            productId: base.productId,
            description: "Revenue test line",
            trackingType: "quantity" as const,
            quantity: 1,
            unitPrice: lineSubtotal,
            unitCost: d("0"),
            subtotal: lineSubtotal,
            discountAmount: discount,
            taxAmount: d(line.tax),
            lineTotal: d(line.total ?? lineSubtotal.sub(discount).add(d(line.tax)).toFixed(2)),
            warrantyMonths: 0,
          }
        }),
      },
    },
    select: { id: true },
  })
  return created.id
}

const year = { from: "2099-01-01", to: "2099-12-31" }

describe("revenue: known invoices", () => {
  it("counts each kind of income to the cent, and only finalized invoices", async () => {
    await rolledBack(async (tx) => {
      // Sales: two lines with a discount, and a second sale.
      await invoice(tx, { lines: [{ subtotal: "100000.00", discount: "10000.00", tax: "16200.00" }, { subtotal: "0.10", tax: "0.02" }] })
      await invoice(tx, { lines: [{ subtotal: "0.20", tax: "0.04" }] })
      // Repair: two parts and a service charge; and one with a charge only, as most are.
      await invoice(tx, { type: "service", charge: { amount: "4500.00", rate: "18" }, lines: [{ subtotal: "1500.00", tax: "270.00" }, { subtotal: "999.99", tax: "180.00" }] })
      await invoice(tx, { type: "service", charge: { amount: "8474.58", rate: "18" } })
      // Warranty: a 0.00 replacement line with a fee, and an old one counted whole.
      await invoice(tx, { type: "warranty", charge: { amount: "1000.00", rate: "0" }, lines: [{ subtotal: "0.00", tax: "0.00" }] })
      await invoice(tx, { type: "warranty", lines: [{ subtotal: "250.00", tax: "45.00" }] })
      // None of these count: not finalized, or deleted. The one cancelled after finalizing counts, and as a minus in the
      // same month, so it leaves the month's net as it was.
      await invoice(tx, { status: "draft", lines: [{ subtotal: "777.00", tax: "0.00" }] })
      await invoice(tx, { status: "draft", type: "service", charge: { amount: "500.00", rate: "18" } })
      await invoice(tx, { status: "cancelled", lines: [{ subtotal: "888.00", tax: "0.00" }] })
      await invoice(tx, { status: "cancelledAfterFinalized", lines: [{ subtotal: "999.00", tax: "0.00" }] })
      await invoice(tx, { isDeleted: true, lines: [{ subtotal: "555.00", tax: "0.00" }] })

      const { total, months } = await revenue(year, tx)
      expect(text(total.net.sales)).toEqual({ invoices: 2, net: "90000.30", vat: "16200.06", gross: "106200.36" })
      expect(text(total.net.repairParts)).toEqual({ invoices: 1, net: "2499.99", vat: "450.00", gross: "2949.99" })
      expect(text(total.net.repairCharges)).toEqual({ invoices: 2, net: "12974.58", vat: "2335.42", gross: "15310.00" })
      expect(text(total.net.warrantyFees)).toEqual({ invoices: 2, net: "1250.00", vat: "45.00", gross: "1295.00" })
      expect(text(total.net.total)).toEqual({ invoices: 6, net: "106724.87", vat: "19030.48", gross: "125755.35" })
      expect(text(total.invoiced.total)).toEqual({ invoices: 7, net: "107723.87", vat: "19030.48", gross: "126754.35" })
      expect(text(total.cancelled.total)).toEqual({ invoices: 1, net: "999.00", vat: "0.00", gross: "999.00" })
      expect(months.map((m) => m.month)).toEqual(["2099-03"])
    })
  })

  it("puts an invoice in the month and on the day it was finalized in the company's timezone", async () => {
    const { timezone } = await getSettings()
    await rolledBack(async (tx) => {
      // The last and first instant of 1 February in the company's timezone, worked out by Postgres from its zone rules.
      const { start, end } = only(await tx.$queryRaw<{ start: Date; end: Date }[]>`
        SELECT ('2099-02-01'::date::timestamp AT TIME ZONE ${timezone}) AS start,
               ('2099-02-02'::date::timestamp AT TIME ZONE ${timezone}) AS "end"`)
      const justBefore = new Date(start.getTime() - 1).toISOString()
      await invoice(tx, { finalizedAt: justBefore, lines: [{ subtotal: "10.00", tax: "0.00" }] })
      await invoice(tx, { finalizedAt: start.toISOString(), lines: [{ subtotal: "20.00", tax: "0.00" }] })
      await invoice(tx, { finalizedAt: new Date(end.getTime() - 1).toISOString(), lines: [{ subtotal: "40.00", tax: "0.00" }] })
      await invoice(tx, { finalizedAt: end.toISOString(), lines: [{ subtotal: "80.00", tax: "0.00" }] })

      const { months } = await revenue(year, tx)
      expect(months.map((m) => [m.month, m.net.total.gross.toFixed(2)])).toEqual([["2099-01", "10.00"], ["2099-02", "140.00"]])
      // One day, both ends included.
      expect(text((await revenue({ from: "2099-02-01", to: "2099-02-01" }, tx)).total.net.total)).toEqual({ invoices: 2, net: "60.00", vat: "0.00", gross: "60.00" })
      expect(text((await revenue({ from: "2099-01-31", to: "2099-01-31" }, tx)).total.net.total)).toEqual({ invoices: 1, net: "10.00", vat: "0.00", gross: "10.00" })
    })
  })

  it("counts only the chosen branch's invoices, and the branches add up to all", async () => {
    await rolledBack(async (tx) => {
      const used = new Set((await tx.branch.findMany({ select: { code: true } })).map((b) => b.code))
      const code = Array.from({ length: 98 }, (_, i) => String(99 - i)).find((c) => !used.has(c))!
      const other = await tx.branch.create({ data: { code, name: `Revenue test branch ${Date.now()}` }, select: { id: true } })
      await invoice(tx, { lines: [{ subtotal: "100.00", tax: "18.00" }] })
      await invoice(tx, { branchId: other.id, lines: [{ subtotal: "300.00", tax: "54.00" }] })

      const all = await revenue(year, tx)
      const main = await revenue({ ...year, branchId: base.branchId }, tx)
      const theOther = await revenue({ ...year, branchId: other.id }, tx)
      expect(text(main.total.net.total)).toEqual({ invoices: 1, net: "100.00", vat: "18.00", gross: "118.00" })
      expect(text(theOther.total.net.total)).toEqual({ invoices: 1, net: "300.00", vat: "54.00", gross: "354.00" })
      expect(main.total.net.total.gross.add(theOther.total.net.total.gross).equals(all.total.net.total.gross)).toBe(true)
    })
  })

  it("a period without invoices is all zero", async () => {
    const { months, total } = await revenue(year)
    expect(months).toEqual([])
    expect(text(total.net.total)).toEqual(zero)
  })

  it("refuses to report when a finalized invoice's stored amounts don't add up", async () => {
    await rolledBack(async (tx) => {
      await invoice(tx, { lines: [{ subtotal: "100.00", tax: "18.00" }], header: { grandTotal: "118.01" } })
      await expect(revenue(year, tx)).rejects.toThrow(RevenueMismatchError)
    })
  })
})

describe("checkInvoiceAmounts: known invoices", () => {
  it("finds nothing wrong with invoices stored as the services store them", async () => {
    await rolledBack(async (tx) => {
      const ids = [
        await invoice(tx, { lines: [{ subtotal: "4750.00", discount: "475.00", tax: "769.50" }, { subtotal: "0.10", tax: "0.02" }] }),
        await invoice(tx, { type: "service", charge: { amount: "1234.57", rate: "18" }, lines: [{ subtotal: "500.00", tax: "90.00" }] }),
        await invoice(tx, { type: "service", charge: { amount: "8474.58", rate: "18" } }),
        await invoice(tx, { type: "warranty", charge: { amount: "1000.00", rate: "0" }, lines: [{ subtotal: "0.00", tax: "0.00" }] }),
        await invoice(tx, { status: "draft" }),
      ]
      expect(await checkInvoiceAmounts(ids, tx)).toEqual([])
    })
  })

  it("names every way an invoice's amounts can be wrong", async () => {
    await rolledBack(async (tx) => {
      const broken = {
        total: await invoice(tx, { lines: [{ subtotal: "100.00", tax: "18.00" }], header: { grandTotal: "118.01" } }),
        line: await invoice(tx, { lines: [{ subtotal: "100.00", tax: "18.00", total: "117.99" }] }),
        subtotal: await invoice(tx, { lines: [{ subtotal: "100.00", tax: "0.00" }], header: { subtotal: "0.00", grandTotal: "0.00" } }),
        discount: await invoice(tx, { lines: [{ subtotal: "100.00", discount: "10.00", tax: "0.00" }], header: { discountTotal: "0.00", grandTotal: "100.00" } }),
        chargeVat: await invoice(tx, { type: "service", charge: { amount: "1000.00", rate: "18" }, header: { taxTotal: "179.99", grandTotal: "1179.99" } }),
        noLines: await invoice(tx, { header: { subtotal: "50.00", grandTotal: "50.00" } }),
      }
      const problems = await checkInvoiceAmounts(Object.values(broken), tx)
      const of = (id: number) => problems.filter((p) => p.invoiceId === id).map((p) => p.problem)
      expect(of(broken.total)).toEqual(["total 118.01, but subtotal − discount + VAT is 118.00"])
      expect(of(broken.line)).toEqual(["1 line(s) whose total isn't subtotal − discount + VAT"])
      expect(of(broken.subtotal)).toEqual(["subtotal 0.00, but its lines and charge come to 100.00"])
      expect(of(broken.discount)).toEqual(["discount 0.00, but its lines' discounts come to 10.00"])
      expect(of(broken.chargeVat)).toEqual(["VAT 179.99, but its lines' and charge's VAT come to 180.00"])
      expect(of(broken.noLines)).toEqual(["subtotal 50.00, but its lines and charge come to 0.00"])
    })
  })
})

describe("revenue: cancelled invoices", () => {
  it("a month's figures stay as they were when one of its invoices is cancelled in a later month", async () => {
    await rolledBack(async (tx) => {
      const november = { from: "2099-11-01", to: "2099-11-30" }
      const december = { from: "2099-12-01", to: "2099-12-31" }
      await invoice(tx, { finalizedAt: "2099-11-10T06:00:00Z", lines: [{ subtotal: "500.00", tax: "90.00" }] })
      const cancelledLater = await invoice(tx, { finalizedAt: "2099-11-20T06:00:00Z", lines: [{ subtotal: "1000.00", discount: "100.00", tax: "162.00" }] })
      await invoice(tx, { type: "service", finalizedAt: "2099-11-21T06:00:00Z", charge: { amount: "4500.00", rate: "18" }, lines: [{ subtotal: "1500.00", tax: "270.00" }] })
      await invoice(tx, { finalizedAt: "2099-12-05T06:00:00Z", lines: [{ subtotal: "200.00", tax: "36.00" }] })
      const novemberBefore = await revenue(november, tx)
      const decemberBefore = await revenue(december, tx)

      // Cancelled in December, as the services store it: only the status and who and when change.
      await tx.invoice.update({ where: { id: cancelledLater }, data: { status: "cancelledAfterFinalized", cancelledAt: new Date("2099-12-15T06:00:00Z") } })

      const novemberAfter = await revenue(november, tx)
      expect(novemberAfter).toEqual(novemberBefore)
      const decemberAfter = await revenue(december, tx)
      expect(decemberAfter.total.invoiced).toEqual(decemberBefore.total.invoiced)
      expect(text(decemberAfter.total.cancelled.sales)).toEqual({ invoices: 1, net: "900.00", vat: "162.00", gross: "1062.00" })
      expect(text(decemberAfter.total.cancelled.repairCharges)).toEqual(zero)
      expect(text(decemberAfter.total.net.total)).toEqual({ invoices: 0, net: "-700.00", vat: "-126.00", gross: "-826.00" })
      // Over both months the cancelled invoice comes to nothing; the others count once.
      const both = await revenue({ from: november.from, to: december.to }, tx)
      expect(text(both.total.net.sales)).toEqual({ invoices: 2, net: "700.00", vat: "126.00", gross: "826.00" })
      expect(text(both.total.net.repairParts)).toEqual({ invoices: 1, net: "1500.00", vat: "270.00", gross: "1770.00" })
      expect(text(both.total.net.repairCharges)).toEqual({ invoices: 1, net: "4500.00", vat: "810.00", gross: "5310.00" })
    })
  })

  it("each kind of income cancelled in a later month comes back to zero over both months", async () => {
    await rolledBack(async (tx) => {
      const later = "2099-05-02T06:00:00Z"
      await invoice(tx, { status: "cancelledAfterFinalized", cancelledAt: later, lines: [{ subtotal: "12345.67", tax: "2222.22" }] })
      await invoice(tx, { type: "service", status: "cancelledAfterFinalized", cancelledAt: later, charge: { amount: "8474.58", rate: "18" }, lines: [{ subtotal: "999.99", tax: "180.00" }] })
      await invoice(tx, { type: "warranty", status: "cancelledAfterFinalized", cancelledAt: later, charge: { amount: "1000.00", rate: "18" }, lines: [{ subtotal: "0.00", tax: "0.00" }] })
      const { months, total } = await revenue(year, tx)
      expect(months.map((m) => m.month)).toEqual(["2099-03", "2099-05"])
      for (const kind of ["sales", "repairParts", "repairCharges", "warrantyFees", "total"] as const) {
        expect(text(months[0]!.invoiced[kind])).toEqual(text(months[1]!.cancelled[kind]))
        expect(text(total.net[kind])).toEqual(zero)
      }
      expect(text(total.invoiced.repairCharges)).toEqual({ invoices: 1, net: "8474.58", vat: "1525.42", gross: "10000.00" })
    })
  })

  it("puts the minus in the cancelling branch's figures and on the cancelling day in the company's timezone", async () => {
    const { timezone } = await getSettings()
    await rolledBack(async (tx) => {
      const { start } = only(await tx.$queryRaw<{ start: Date }[]>`SELECT ('2099-07-01'::date::timestamp AT TIME ZONE ${timezone}) AS start`)
      await invoice(tx, { status: "cancelledAfterFinalized", finalizedAt: "2099-06-10T06:00:00Z", cancelledAt: new Date(start.getTime() - 1).toISOString(), lines: [{ subtotal: "10.00", tax: "0.00" }] })
      await invoice(tx, { status: "cancelledAfterFinalized", finalizedAt: "2099-06-10T06:00:00Z", cancelledAt: start.toISOString(), lines: [{ subtotal: "20.00", tax: "0.00" }] })
      const { months } = await revenue({ ...year, branchId: base.branchId }, tx)
      expect(months.map((m) => [m.month, m.invoiced.total.gross.toFixed(2), m.cancelled.total.gross.toFixed(2)])).toEqual([
        ["2099-06", "30.00", "10.00"],
        ["2099-07", "0.00", "20.00"],
      ])
    })
  })

  it("a draft or one cancelled before finalizing never counts, on either side", async () => {
    await rolledBack(async (tx) => {
      await invoice(tx, { status: "cancelled", lines: [{ subtotal: "888.00", tax: "0.00" }] })
      await invoice(tx, { status: "draft", lines: [{ subtotal: "777.00", tax: "0.00" }] })
      const { months } = await revenue(year, tx)
      expect(months).toEqual([])
    })
  })
})

describe("revenue guards in the database", () => {
  /** Expects `work` to be refused by the database, then carries on in the same transaction. */
  async function refused(tx: Prisma.TransactionClient, work: () => Promise<unknown>, message: RegExp) {
    await tx.$executeRaw`SAVEPOINT guard`
    await expect(work()).rejects.toThrow(message)
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT guard`
  }

  it("a finalized invoice's amounts, type, branch, date and lines can't change, nor can it be marked deleted", async () => {
    await rolledBack(async (tx) => {
      const id = await invoice(tx, { lines: [{ subtotal: "100.00", tax: "18.00" }] })
      const line = await tx.invoiceItem.findFirstOrThrow({ where: { invoiceId: id }, select: { id: true } })
      const finalizedOnly = /is finalized/
      await refused(tx, () => tx.invoice.update({ where: { id }, data: { grandTotal: d("1.00") } }), finalizedOnly)
      await refused(tx, () => tx.invoice.update({ where: { id }, data: { taxTotal: d("0.00"), grandTotal: d("100.00") } }), finalizedOnly)
      await refused(tx, () => tx.invoice.update({ where: { id }, data: { type: "warranty" } }), finalizedOnly)
      await refused(tx, () => tx.invoice.update({ where: { id }, data: { finalizedAt: new Date("2099-04-01T06:00:00Z") } }), finalizedOnly)
      await refused(tx, () => tx.invoice.update({ where: { id }, data: { isDeleted: true } }), finalizedOnly)
      await refused(tx, () => tx.invoiceItem.update({ where: { id: line.id }, data: { lineTotal: d("1.00") } }), /lines' amounts/)
      await refused(tx, () => tx.invoiceItem.update({ where: { id: line.id }, data: { isDeleted: true } }), /lines' amounts/)
      // What isn't revenue may still change: a line's warranty end, the invoice's notes.
      await tx.invoiceItem.update({ where: { id: line.id }, data: { warrantyEndsAt: new Date("2100-03-15") } })
      await tx.invoice.update({ where: { id }, data: { notes: "still allowed" } })
    })
  })

  it("a finalized invoice only becomes cancelled after finalizing, and then stays so on its cancelling day", async () => {
    await rolledBack(async (tx) => {
      const id = await invoice(tx, { lines: [{ subtotal: "100.00", tax: "18.00" }] })
      await refused(tx, () => tx.invoice.update({ where: { id }, data: { status: "draft" } }), /can't become draft/)
      await refused(tx, () => tx.invoice.update({ where: { id }, data: { status: "cancelled", cancelledAt: new Date("2099-04-01T06:00:00Z") } }), /can't become cancelled/)
      // No cancelling day, or one before it was finalized.
      await refused(tx, () => tx.invoice.update({ where: { id }, data: { status: "cancelledAfterFinalized" } }), /Invoice_revenue_dates_check/)
      await refused(tx, () => tx.invoice.update({ where: { id }, data: { status: "cancelledAfterFinalized", cancelledAt: new Date("2099-03-01T06:00:00Z") } }), /Invoice_revenue_dates_check/)
      await tx.invoice.update({ where: { id }, data: { status: "cancelledAfterFinalized", cancelledAt: new Date("2099-04-01T06:00:00Z") } })
      await refused(tx, () => tx.invoice.update({ where: { id }, data: { status: "finalized" } }), /can't become finalized/)
      await refused(tx, () => tx.invoice.update({ where: { id }, data: { cancelledAt: new Date("2099-05-01T06:00:00Z") } }), /cancellation day/)
      await refused(tx, () => tx.invoice.update({ where: { id }, data: { grandTotal: d("0.00") } }), /is finalized/)
    })
  })

  it("a draft's amounts and lines still change freely", async () => {
    await rolledBack(async (tx) => {
      const id = await invoice(tx, { status: "draft", lines: [{ subtotal: "100.00", tax: "18.00" }] })
      await tx.invoiceItem.updateMany({ where: { invoiceId: id }, data: { isDeleted: true } })
      await tx.invoice.update({ where: { id }, data: { subtotal: d("0.00"), taxTotal: d("0.00"), grandTotal: d("0.00") } })
    })
  })
})

describe("revenue: real invoices (read only)", () => {
  // Every type's figures, summed by the ORM straight from the stored columns, without revenue()'s SQL: what was
  // invoiced in the range (finalized in it, cancelled since or not), or what was cancelled in it after finalizing.
  async function ormRevenue(range: { gte: Date; lt: Date }, side: "invoiced" | "cancelled") {
    const where: Prisma.InvoiceWhereInput =
      side === "invoiced"
        ? { status: { in: ["finalized", "cancelledAfterFinalized"] }, isDeleted: false, finalizedAt: range }
        : { status: "cancelledAfterFinalized", isDeleted: false, cancelledAt: range }
    const byType = await db.invoice.groupBy({ by: ["type"], where, _count: true, _sum: { subtotal: true, discountTotal: true, taxTotal: true, grandTotal: true } })
    const parts = await db.invoiceItem.aggregate({
      where: { isDeleted: false, invoice: { ...where, type: "service" } },
      _sum: { subtotal: true, discountAmount: true, taxAmount: true, lineTotal: true },
    })
    const of = (type: SalesDocumentType) => {
      const sums = byType.find((row) => row.type === type)?._sum
      const net = (sums?.subtotal ?? d("0")).sub(sums?.discountTotal ?? d("0"))
      return { net, vat: sums?.taxTotal ?? d("0"), gross: sums?.grandTotal ?? d("0") }
    }
    const partsAmounts = {
      net: (parts._sum.subtotal ?? d("0")).sub(parts._sum.discountAmount ?? d("0")),
      vat: parts._sum.taxAmount ?? d("0"),
      gross: parts._sum.lineTotal ?? d("0"),
    }
    return { sales: of("sales"), warranty: of("warranty"), service: of("service"), parts: partsAmounts, count: byType.reduce((n, row) => n + row._count, 0) }
  }

  // A day's boundaries in the company's timezone, from Postgres's zone rules.
  async function dayStarts(from: string, toExclusive: string) {
    const { timezone } = await getSettings()
    return only(await db.$queryRaw<{ gte: Date; lt: Date }[]>`
      SELECT (${from}::date::timestamp AT TIME ZONE ${timezone}) AS gte, (${toExclusive}::date::timestamp AT TIME ZONE ${timezone}) AS lt`)
  }

  async function expectSameAsOrm(figures: RevenueFigures, range: { gte: Date; lt: Date }) {
    expectSame(figures.invoiced, await ormRevenue(range, "invoiced"))
    expectSame(figures.cancelled, await ormRevenue(range, "cancelled"))
  }

  function expectSame(revenueFigures: Revenue, orm: Awaited<ReturnType<typeof ormRevenue>>) {
    const same = (amounts: Amounts, expected: { net: Prisma.Decimal; vat: Prisma.Decimal; gross: Prisma.Decimal }) =>
      expect({ net: amounts.net.toFixed(2), vat: amounts.vat.toFixed(2), gross: amounts.gross.toFixed(2) }).toEqual({
        net: expected.net.toFixed(2),
        vat: expected.vat.toFixed(2),
        gross: expected.gross.toFixed(2),
      })
    same(revenueFigures.sales, orm.sales)
    same(revenueFigures.warrantyFees, orm.warranty)
    same(revenueFigures.repairParts, orm.parts)
    same(revenueFigures.repairCharges, { net: orm.service.net.sub(orm.parts.net), vat: orm.service.vat.sub(orm.parts.vat), gross: orm.service.gross.sub(orm.parts.gross) })
    expect(revenueFigures.total.invoices).toBe(orm.count)
  }

  it("all time: equals the ORM's sums of the stored totals, type by type", async () => {
    const figures = await revenue({ from: "1990-01-01", to: "2098-12-31" })
    await expectSameAsOrm(figures.total, await dayStarts("1990-01-01", "2099-01-01"))
    // Over all time every cancelled invoice is also invoiced, so what is left is the amounts of the invoices still
    // finalized, summed by the ORM on its own.
    const stillFinalized = await db.invoice.aggregate({ where: { status: "finalized", isDeleted: false }, _count: true, _sum: { grandTotal: true } })
    expect(figures.total.net.total.gross.toFixed(2)).toBe((stillFinalized._sum.grandTotal ?? d("0")).toFixed(2))
    expect(figures.total.net.total.invoices).toBe(stillFinalized._count)
  })

  it("each of the last 12 months: equals the ORM's sums, and the months add up to the period", async () => {
    // YYYY-MM of the month `back` months before this one.
    const monthBack = (back: number) => {
      const date = new Date()
      date.setUTCDate(1)
      date.setUTCMonth(date.getUTCMonth() - back)
      return date.toISOString().slice(0, 7)
    }
    const months = Array.from({ length: 12 }, (_, index) => monthBack(11 - index))
    const nextMonth = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1)).toISOString().slice(0, 7)
    const lastDay = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10)
    const period = await revenue({ from: `${monthBack(11)}-01`, to: lastDay(monthBack(0)) })
    for (const month of months) {
      const figures = await revenue({ from: `${month}-01`, to: lastDay(month) })
      await expectSameAsOrm(figures.total, await dayStarts(`${month}-01`, `${nextMonth(month)}-01`))
      const inPeriod = period.months.find((m) => m.month === month)
      for (const side of ["invoiced", "cancelled", "net"] as const) {
        expect(inPeriod?.[side].total.gross.toFixed(2) ?? "0.00").toBe(figures.total[side].total.gross.toFixed(2))
      }
    }
  })

  it("no real invoice holds amounts that don't add up (only test fixtures may)", async () => {
    const problems = await checkInvoiceAmounts()
    expect(problems.filter((p) => !p.number.startsWith("TEST-"))).toEqual([])
  })
})
