import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { Prisma } from "#generated/prisma/client.js"
import { checkExpectedTotal, fromHundredths, toHundredths, TotalsChangedError } from "./cents.js"
import {
  AmountError,
  documentAmounts,
  formatHundredths,
  lineVatRate,
  parseHundredths,
  type DiscountType,
  type DocumentAmounts,
  type LineInput,
  type VatMethod,
} from "./documentAmounts.js"

// The worked examples are shared with the client (GP-ERP-Client/src/pages/MoneyDocuments/documentAmounts.cases.json), whose check runs
// the same ones, so both sides give the same figures to the cent.

interface CaseLine {
  quantity: number
  unitPrice: string
  discountType: DiscountType
  discountValue: string
  vatRate: string
}

interface Cases {
  vatRates: { name: string; method: VatMethod; companyRate: string; productRate: string | null; expected: string }[]
  cases: {
    name: string
    lines: CaseLine[]
    expected: Record<string, unknown>
  }[]
  errors: {
    name: string
    lines: CaseLine[]
    expected: { lineNo: number; problem: string }
  }[]
}

const examples = JSON.parse(readFileSync(new URL("./documentAmounts.cases.json", import.meta.url), "utf8")) as Cases

const hundredths = (text: string) => {
  const value = parseHundredths(text)
  if (value === null) throw new Error(`Bad example value: ${text}`)
  return value
}

const toInput = (line: CaseLine): LineInput => ({
  quantity: BigInt(line.quantity),
  unitPrice: hundredths(line.unitPrice),
  discountType: line.discountType,
  discountValue: hundredths(line.discountValue),
  vatRate: hundredths(line.vatRate),
})

const asText = (amounts: DocumentAmounts) => ({
  lines: amounts.lines.map((line) => ({
    subtotal: formatHundredths(line.subtotal),
    discount: formatHundredths(line.discount),
    taxable: formatHundredths(line.taxable),
    vat: formatHundredths(line.vat),
    total: formatHundredths(line.total),
  })),
  subtotal: formatHundredths(amounts.subtotal),
  discount: formatHundredths(amounts.discount),
  taxable: formatHundredths(amounts.taxable),
  vat: formatHundredths(amounts.vat),
  grandTotal: formatHundredths(amounts.grandTotal),
})

describe("lineVatRate: worked examples", () => {
  it.each(examples.vatRates)("$name", ({ method, companyRate, productRate, expected }) => {
    const rate = lineVatRate(method, hundredths(companyRate), productRate === null ? null : hundredths(productRate))
    expect(formatHundredths(rate)).toBe(expected)
  })
})

describe("documentAmounts: worked examples", () => {
  it.each(examples.cases)("$name", ({ lines, expected }) => {
    expect(asText(documentAmounts(lines.map(toInput)))).toEqual(expected)
  })

  it.each(examples.errors)("refuses: $name", ({ lines, expected }) => {
    expect(() => documentAmounts(lines.map(toInput))).toThrow(AmountError)
    try {
      documentAmounts(lines.map(toInput))
    } catch (error) {
      expect({
        lineNo: (error as AmountError).lineNo,
        problem: (error as AmountError).problem,
      }).toEqual(expected)
    }
  })
})

describe("documentAmounts: every result adds up", () => {
  it.each(examples.cases)("$name", ({ lines }) => {
    const amounts = documentAmounts(lines.map(toInput))
    const sum = (pick: (line: DocumentAmounts["lines"][number]) => bigint) =>
      amounts.lines.reduce((total, line) => total + pick(line), 0n)
    expect(sum((line) => line.vat)).toBe(amounts.vat)
    expect(sum((line) => line.total)).toBe(amounts.grandTotal)
    expect(amounts.taxable + amounts.vat).toBe(amounts.grandTotal)
    for (const line of amounts.lines) expect(line.subtotal - line.discount + line.vat).toBe(line.total)
  })
})

describe("parseHundredths / formatHundredths", () => {
  it("reads up to 2 decimals and nothing else", () => {
    expect(parseHundredths("1250.5")).toBe(125050n)
    expect(parseHundredths("0.07")).toBe(7n)
    expect(parseHundredths("18")).toBe(1800n)
    expect(parseHundredths("1.234")).toBeNull()
    expect(parseHundredths("-1")).toBeNull()
    expect(parseHundredths("1,000")).toBeNull()
    expect(parseHundredths("")).toBeNull()
  })

  it("writes 2 decimals", () => {
    expect(formatHundredths(125050n)).toBe("1250.50")
    expect(formatHundredths(7n)).toBe("0.07")
    expect(formatHundredths(0n)).toBe("0.00")
    expect(formatHundredths(-150n)).toBe("-1.50")
  })
})

describe("cents.ts", () => {
  it("turns Decimals into hundredths and back without rounding", () => {
    expect(toHundredths(new Prisma.Decimal("1250.5"))).toBe(125050n)
    expect(toHundredths(new Prisma.Decimal(18))).toBe(1800n)
    expect(fromHundredths(125050n).equals(new Prisma.Decimal("1250.50"))).toBe(true)
  })

  it("refuses a value with more than 2 decimals instead of cutting it", () => {
    expect(() => toHundredths(new Prisma.Decimal("1.005"))).toThrow()
  })
})

describe("checkExpectedTotal", () => {
  const d = (text: string) => new Prisma.Decimal(text)
  const built = {
    lines: [
      {
        lineNo: 1,
        productId: "p1",
        taxRate: d("18"),
        subtotal: d("100"),
        discountAmount: d("0"),
        taxAmount: d("18"),
        lineTotal: d("118"),
      },
    ],
    totals: { subtotal: d("100"), discountTotal: d("0"), taxTotal: d("18"), grandTotal: d("118") },
  }

  it("lets the save go on when nothing was sent, or the totals are equal to the cent", () => {
    expect(() => checkExpectedTotal("quotation", undefined, built)).not.toThrow()
    expect(() => checkExpectedTotal("quotation", d("118.00"), built)).not.toThrow()
  })

  it("refuses a difference of even one cent, with the server's figures", () => {
    try {
      checkExpectedTotal("quotation", d("118.01"), built)
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(TotalsChangedError)
      expect((error as TotalsChangedError).statusCode).toBe(409)
      expect((error as TotalsChangedError).details).toMatchObject({
        grandTotal: 118,
        lines: [{ lineNo: 1, lineTotal: 118 }],
      })
    }
  })
})
