import { describe, expect, it } from "vitest"
import { Prisma, type SalesDocumentType } from "#generated/prisma/client.js"
import { RevenueMismatchError, splitRevenue, type Amounts, type RevenueRow } from "../revenue.rules.js"

const d = (value: string) => new Prisma.Decimal(value)
const text = ({ invoices, net, vat, gross }: Amounts) => ({ invoices, net: net.toFixed(2), vat: vat.toFixed(2), gross: gross.toFixed(2) })

function row(type: SalesDocumentType, net: string, vat: string, overrides: Partial<RevenueRow> = {}): RevenueRow {
  return {
    month: "2026-11",
    side: "invoiced",
    type,
    invoices: 1,
    net: d(net),
    vat: d(vat),
    gross: d(net).add(d(vat)),
    partsInvoices: 0,
    partsNet: d("0"),
    partsVat: d("0"),
    partsGross: d("0"),
    ...overrides,
  }
}

const kinds = ["sales", "repairParts", "repairCharges", "warrantyFees"] as const

describe("splitRevenue", () => {
  it("puts each type of invoice in its own income and the total is their sum", () => {
    const { total } = splitRevenue([
      row("sales", "1000.00", "180.00", { invoices: 3 }),
      row("warranty", "2000.00", "360.00", { invoices: 2 }),
      row("service", "5500.00", "990.00", { invoices: 2, partsInvoices: 1, partsNet: d("1000.00"), partsVat: d("180.00"), partsGross: d("1180.00") }),
    ])
    expect(text(total.net.sales)).toEqual({ invoices: 3, net: "1000.00", vat: "180.00", gross: "1180.00" })
    expect(text(total.net.warrantyFees)).toEqual({ invoices: 2, net: "2000.00", vat: "360.00", gross: "2360.00" })
    expect(text(total.net.repairParts)).toEqual({ invoices: 1, net: "1000.00", vat: "180.00", gross: "1180.00" })
    // A repair invoice's charge is what it holds beyond its parts.
    expect(text(total.net.repairCharges)).toEqual({ invoices: 2, net: "4500.00", vat: "810.00", gross: "5310.00" })
    expect(text(total.net.total)).toEqual({ invoices: 7, net: "8500.00", vat: "1530.00", gross: "10030.00" })
  })

  it("never rounds: cents that would drift in floating point add up exactly", () => {
    // 0.1 + 0.2 is 0.30000000000000004 in JS numbers; ten thousand of them would be off by cents.
    const rows = Array.from({ length: 10_000 }, (_, index) => row("sales", index % 2 ? "0.10" : "0.20", "0.01", { month: `2026-${String((index % 12) + 1).padStart(2, "0")}` }))
    const { total, months } = splitRevenue(rows)
    expect(text(total.net.total)).toEqual({ invoices: 10_000, net: "1500.00", vat: "100.00", gross: "1600.00" })
    expect(months).toHaveLength(12)
  })

  it("keeps amounts far beyond a JS number's exact range", () => {
    // Decimal(14, 2) holds up to 999,999,999,999.99; a long period sums many of them.
    const big = "999999999999.99"
    const { total } = splitRevenue(Array.from({ length: 1000 }, () => row("sales", big, "0.01")))
    expect(total.net.total.net.toFixed(2)).toBe("999999999999990.00")
    expect(total.net.total.gross.toFixed(2)).toBe("1000000000000000.00")
  })

  it("lists months oldest first and the period is the sum of its months", () => {
    const { months, total } = splitRevenue([
      row("sales", "300.00", "54.00", { month: "2026-12" }),
      row("sales", "100.00", "18.00", { month: "2026-10" }),
      row("warranty", "50.00", "0.00", { month: "2026-12" }),
      row("service", "200.00", "36.00", { month: "2026-11" }),
    ])
    expect(months.map((m) => m.month)).toEqual(["2026-10", "2026-11", "2026-12"])
    expect(months[2] && text(months[2].net.total)).toEqual({ invoices: 2, net: "350.00", vat: "54.00", gross: "404.00" })
    for (const kind of [...kinds, "total"] as const) {
      const summed = months.reduce((sum, month) => sum.add(month.net[kind].gross), d("0"))
      expect(summed.equals(total.net[kind].gross)).toBe(true)
    }
  })

  it("in every month, the four incomes add up to the total to the cent", () => {
    const { months } = splitRevenue([
      row("sales", "12345.67", "2222.22"),
      row("service", "8474.58", "1525.42", { partsInvoices: 1, partsNet: d("3999.99"), partsVat: d("720.00"), partsGross: d("4719.99") }),
      row("warranty", "0.00", "0.00"),
    ])
    for (const month of months) {
      for (const field of ["net", "vat", "gross"] as const) {
        const sum = kinds.reduce((total, kind) => total.add(month.net[kind][field]), d("0"))
        expect(sum.equals(month.net.total[field])).toBe(true)
      }
    }
  })

  it("a period with no finalized invoice is all zero", () => {
    const { months, total } = splitRevenue([])
    expect(months).toEqual([])
    expect(text(total.net.total)).toEqual({ invoices: 0, net: "0.00", vat: "0.00", gross: "0.00" })
  })

  it("refuses stored amounts whose VAT doesn't add up to the total", () => {
    expect(() => splitRevenue([row("sales", "100.00", "18.00", { gross: d("118.01") })])).toThrow(RevenueMismatchError)
  })

  it("refuses repair invoices whose part lines hold more than the invoices", () => {
    const broken = row("service", "100.00", "18.00", { partsInvoices: 1, partsNet: d("150.00"), partsVat: d("27.00"), partsGross: d("177.00") })
    expect(() => splitRevenue([broken])).toThrow(/below 0/)
  })

  it("refuses part lines whose own VAT doesn't add up", () => {
    const broken = row("service", "100.00", "18.00", { partsInvoices: 1, partsNet: d("50.00"), partsVat: d("9.00"), partsGross: d("60.00") })
    expect(() => splitRevenue([broken])).toThrow(RevenueMismatchError)
  })

  it("a cancelled invoice stays in its own month and is a minus in the month it was cancelled", () => {
    // A 1,180.00 sale invoiced in November and cancelled in December, beside other sales.
    const { months, total } = splitRevenue([
      row("sales", "1000.00", "180.00", { month: "2026-11", invoices: 2, gross: d("1180.00") }),
      row("sales", "500.00", "90.00", { month: "2026-12" }),
      row("sales", "1000.00", "180.00", { month: "2026-12", side: "cancelled", invoices: 1 }),
    ])
    const [november, december] = months
    expect(november && text(november.net.sales)).toEqual({ invoices: 2, net: "1000.00", vat: "180.00", gross: "1180.00" })
    expect(november && text(november.cancelled.total)).toEqual({ invoices: 0, net: "0.00", vat: "0.00", gross: "0.00" })
    expect(december && text(december.invoiced.sales)).toEqual({ invoices: 1, net: "500.00", vat: "90.00", gross: "590.00" })
    expect(december && text(december.cancelled.sales)).toEqual({ invoices: 1, net: "1000.00", vat: "180.00", gross: "1180.00" })
    // More cancelled than invoiced: December is below 0, and the two months come to what is left.
    expect(december && text(december.net.sales)).toEqual({ invoices: 0, net: "-500.00", vat: "-90.00", gross: "-590.00" })
    expect(text(total.net.total)).toEqual({ invoices: 2, net: "500.00", vat: "90.00", gross: "590.00" })
  })

  it("an invoice invoiced and cancelled in one month makes that month zero, in every kind", () => {
    const service = { partsInvoices: 1, partsNet: d("1000.00"), partsVat: d("180.00"), partsGross: d("1180.00") }
    const rows = [row("sales", "12345.67", "2222.22"), row("service", "8474.58", "1525.42", service), row("warranty", "1000.00", "0.00")]
    const { months, total } = splitRevenue([...rows, ...rows.map((r) => ({ ...r, side: "cancelled" as const }))])
    expect(months).toHaveLength(1)
    for (const kind of [...kinds, "total"] as const) {
      expect(text(total.net[kind])).toEqual({ invoices: 0, net: "0.00", vat: "0.00", gross: "0.00" })
      expect(text(total.invoiced[kind])).toEqual(text(total.cancelled[kind]))
    }
  })

  it("in every month, net is invoiced less cancelled, kind by kind, to the cent", () => {
    const { months } = splitRevenue([
      row("sales", "0.10", "0.02", { month: "2026-10" }),
      row("sales", "0.20", "0.04", { month: "2026-11", side: "cancelled" }),
      row("service", "300.00", "54.00", { month: "2026-11", side: "cancelled", partsInvoices: 1, partsNet: d("100.00"), partsVat: d("18.00"), partsGross: d("118.00") }),
      row("warranty", "0.01", "0.00", { month: "2026-11" }),
    ])
    for (const month of months) {
      for (const kind of [...kinds, "total"] as const) {
        for (const field of ["net", "vat", "gross"] as const) {
          expect(month.invoiced[kind][field].sub(month.cancelled[kind][field]).equals(month.net[kind][field])).toBe(true)
        }
      }
    }
  })

  it("refuses a cancelled invoice whose stored amounts don't add up, as an invoiced one", () => {
    expect(() => splitRevenue([row("sales", "100.00", "18.00", { side: "cancelled", gross: d("118.01") })])).toThrow(RevenueMismatchError)
  })
})
