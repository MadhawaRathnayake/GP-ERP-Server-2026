import { db } from "#core/db.js"
import { Prisma } from "#generated/prisma/client.js"
import { getSettings } from "#modules/admin/settings/settings.service.js"
import { checkPeriod, checkRowCount } from "./invoice-report.rules.js"
import type { InvoiceReportQuery } from "./invoice-report.schema.js"

// The invoice report: invoices of every kind (sales, service, warranty) finalized in a period (by their finalized date, the date printed on them), read
// straight from the database on every request. Rows and totals are the invoices still finalized; those finalized in the
// period and cancelled since are counted apart. Amounts are the stored ones, summed by the database.

/** The screen's report: a few columns per invoice and the totals. */
export async function invoiceReport(query: InvoiceReportQuery) {
  const where = await finalizedIn(query)
  const [rows, sums, cancelled] = await Promise.all([
    db.invoice.findMany({
      where,
      orderBy: [{ finalizedAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        invoiceNumber: true,
        type: true,
        finalizedAt: true,
        paymentMethod: true,
        grandTotal: true,
        branchId: true,
        customer: { select: { name: true } },
        salesManager: { select: { name: true } },
        branch: { select: { name: true } },
      },
    }),
    db.invoice.aggregate({ where, _count: true, _sum: { subtotal: true, discountTotal: true, taxTotal: true, grandTotal: true } }),
    db.invoice.aggregate({ where: { ...where, status: "cancelledAfterFinalized" }, _count: true, _sum: { grandTotal: true } }),
  ])
  return {
    rows: rows.map(({ customer, salesManager, branch, invoiceNumber, finalizedAt, ...row }) => ({
      ...row,
      // Always set on a finalized invoice; the fallbacks only satisfy the types.
      invoiceNumber: invoiceNumber ?? "",
      finalizedAt: finalizedAt ?? new Date(0),
      customerName: customer.name,
      salesManagerName: salesManager.name,
      branchName: branch.name,
    })),
    totals: {
      invoices: sums._count,
      subtotal: sums._sum.subtotal ?? zero(),
      discount: sums._sum.discountTotal ?? zero(),
      vat: sums._sum.taxTotal ?? zero(),
      total: sums._sum.grandTotal ?? zero(),
    },
    cancelled: { invoices: cancelled._count, total: cancelled._sum.grandTotal ?? zero() },
  }
}

/** Every detail of the same invoices, with their lines, for the Excel. */
export async function invoiceReportDetails(query: InvoiceReportQuery) {
  const where = await finalizedIn(query)
  const party = { select: { name: true } } as const
  return db.invoice.findMany({
    where,
    // Excel files always list the latest first.
    orderBy: [{ finalizedAt: "desc" }, { id: "desc" }],
    include: {
      customer: { select: { code: true, name: true, phones: true, email: true, contactPerson: true, vatNumber: true } },
      salesManager: party,
      itemPreparer: party,
      finalizer: party,
      creator: party,
      branch: party,
      quotation: { select: { quotationNumber: true } },
      items: {
        where: { isDeleted: false },
        orderBy: { lineNo: "asc" },
        include: { product: { select: { sku: true } } },
      },
    },
  })
}

// The filter both use, after checking the period and the number of invoices (the report's limits).
async function finalizedIn({ from, to, branch, type }: InvoiceReportQuery) {
  checkPeriod(from, to)
  const { timezone } = await getSettings()
  // The two days' midnights in the company's timezone, worked out by the database like the other date filters.
  const [period] = await db.$queryRaw<{ start: Date; end: Date }[]>`
    SELECT (${from}::date::timestamp AT TIME ZONE ${timezone}) AS start,
           ((${to}::date + 1)::timestamp AT TIME ZONE ${timezone}) AS "end"`
  if (!period) throw new Error("The period could not be worked out")
  const where = {
    status: "finalized",
    isDeleted: false,
    finalizedAt: { gte: period.start, lt: period.end },
    ...(branch === undefined ? {} : { branchId: branch }),
    ...(type === undefined ? {} : { type }),
  } satisfies Prisma.InvoiceWhereInput
  checkRowCount(await db.invoice.count({ where }))
  return where
}

function zero() {
  return new Prisma.Decimal(0)
}
