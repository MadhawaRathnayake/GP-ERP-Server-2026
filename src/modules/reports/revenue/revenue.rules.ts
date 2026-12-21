import { Prisma, type SalesDocumentType } from "#generated/prisma/client.js"

// What counts as income, and of which kind (after-sales plan D2, D10). Every report and overview takes its figures
// from here, so no two of them can disagree. A month's figures never change once it is over: an invoice counts in the
// month it was finalized, and if it is cancelled later its same stored amounts count as a minus in the month it was
// cancelled (credit-note style), so `net` is `invoiced` − `cancelled`. Plain functions with no database access, so revenue.rules.test.ts can
// check them directly; revenue.service.ts sums the stored columns and hands the sums to splitRevenue.

const ZERO = new Prisma.Decimal(0)

/** Income without VAT (`net`), its VAT and the two together (`gross`), and how many invoices it comes from. */
export interface Amounts {
  invoices: number
  net: Prisma.Decimal
  vat: Prisma.Decimal
  gross: Prisma.Decimal
}

/**
 * Sales: sales invoices. Repair parts: the spare-part lines of repair (service) invoices. Repair charges: the rest of
 * those invoices, their service charge and its VAT. Warranty fees: warranty invoices (the replacement lines are 0.00, so
 * that is their fee; an old imported one is counted whole). `total` is every invoice; its amounts are always the sum of
 * the four (not its count: a repair invoice with parts is counted in both repair figures).
 */
export interface Revenue {
  sales: Amounts
  repairParts: Amounts
  repairCharges: Amounts
  warrantyFees: Amounts
  total: Amounts
}

/** A month's income, the invoices cancelled in it (their amounts as they were invoiced), and the one less the other. */
export interface RevenueFigures {
  invoiced: Revenue
  cancelled: Revenue
  net: Revenue
}

/**
 * One month's invoices of one type, as the database summed their stored columns: those finalized in the month
 * (`invoiced`), or those cancelled in it after they were finalized (`cancelled`).
 */
export interface RevenueRow {
  month: string // YYYY-MM in the company's timezone
  side: "invoiced" | "cancelled"
  type: SalesDocumentType
  invoices: number
  net: Prisma.Decimal // subtotal − discount
  vat: Prisma.Decimal
  gross: Prisma.Decimal
  partsInvoices: number // repair invoices with at least one part line
  partsNet: Prisma.Decimal
  partsVat: Prisma.Decimal
  partsGross: Prisma.Decimal
}

/** Stored amounts that can't be split into income without making a figure up: the report stops instead. */
export class RevenueMismatchError extends Error {
  constructor(month: string, type: SalesDocumentType, problem: string) {
    super(`Revenue of ${month} (${type} invoices) can't be worked out: ${problem}. Run checkInvoiceAmounts() to find the invoice`)
  }
}

const none = (): Amounts => ({ invoices: 0, net: ZERO, vat: ZERO, gross: ZERO })
const emptyRevenue = (): Revenue => ({ sales: none(), repairParts: none(), repairCharges: none(), warrantyFees: none(), total: none() })
const add = (a: Amounts, b: Amounts): Amounts => ({ invoices: a.invoices + b.invoices, net: a.net.add(b.net), vat: a.vat.add(b.vat), gross: a.gross.add(b.gross) })
const sub = (a: Amounts, b: Amounts): Amounts => ({ invoices: a.invoices - b.invoices, net: a.net.sub(b.net), vat: a.vat.sub(b.vat), gross: a.gross.sub(b.gross) })
const emptyFigures = (): RevenueFigures => ({ invoiced: emptyRevenue(), cancelled: emptyRevenue(), net: emptyRevenue() })

function assertAddsUp(row: RevenueRow, part: string, { net, vat, gross }: Amounts) {
  if (!net.add(vat).equals(gross)) {
    throw new RevenueMismatchError(row.month, row.type, `${part}: ${net.toFixed(2)} + VAT ${vat.toFixed(2)} isn't ${gross.toFixed(2)}`)
  }
  if (net.isNegative() || vat.isNegative()) throw new RevenueMismatchError(row.month, row.type, `${part} is below 0`)
}

/** One row's share of each kind of income. Only sums and differences of stored amounts: nothing is rounded. */
function rowRevenue(row: RevenueRow): Revenue {
  const whole: Amounts = { invoices: row.invoices, net: row.net, vat: row.vat, gross: row.gross }
  assertAddsUp(row, "the invoices", whole)
  const revenue = emptyRevenue()
  revenue.total = whole
  if (row.type === "sales") revenue.sales = whole
  else if (row.type === "warranty") revenue.warrantyFees = whole
  else {
    const parts: Amounts = { invoices: row.partsInvoices, net: row.partsNet, vat: row.partsVat, gross: row.partsGross }
    // The charge is what the invoices hold beyond their part lines, so parts + charges is the invoices' total exactly.
    const charges: Amounts = { invoices: row.invoices, net: row.net.sub(parts.net), vat: row.vat.sub(parts.vat), gross: row.gross.sub(parts.gross) }
    assertAddsUp(row, "the part lines", parts)
    assertAddsUp(row, "the service charges", charges)
    revenue.repairParts = parts
    revenue.repairCharges = charges
  }
  return revenue
}

function combine(a: Revenue, b: Revenue, op: (x: Amounts, y: Amounts) => Amounts): Revenue {
  return {
    sales: op(a.sales, b.sales),
    repairParts: op(a.repairParts, b.repairParts),
    repairCharges: op(a.repairCharges, b.repairCharges),
    warrantyFees: op(a.warrantyFees, b.warrantyFees),
    total: op(a.total, b.total),
  }
}

function addFigures(a: RevenueFigures, b: RevenueFigures): RevenueFigures {
  const invoiced = combine(a.invoiced, b.invoiced, add)
  const cancelled = combine(a.cancelled, b.cancelled, add)
  return { invoiced, cancelled, net: combine(invoiced, cancelled, sub) }
}

/**
 * Each month's figures by kind, oldest first, and the whole period's. A month with nothing invoiced or cancelled isn't
 * listed. A month's `net` may be below 0 when more was cancelled in it than invoiced.
 */
export function splitRevenue(rows: readonly RevenueRow[]): { months: (RevenueFigures & { month: string })[]; total: RevenueFigures } {
  const byMonth = new Map<string, RevenueFigures>()
  for (const row of rows) {
    const figures = emptyFigures()
    figures[row.side] = rowRevenue(row)
    byMonth.set(row.month, addFigures(byMonth.get(row.month) ?? emptyFigures(), figures))
  }
  const months = [...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, figures]) => ({ month, ...figures }))
  return { months, total: months.reduce<RevenueFigures>((sum, month) => addFigures(sum, month), emptyFigures()) }
}
