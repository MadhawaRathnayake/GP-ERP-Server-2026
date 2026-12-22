import { db } from "#core/db.js"
import { Prisma } from "#generated/prisma/client.js"
import { getSettings } from "#modules/admin/settings/settings.service.js"
import { checkAmountRange, checkPeriod, checkRowCount, statusIn } from "./invoice-report.rules.js"
import type { InvoiceReportQuery } from "./invoice-report.schema.js"

export async function invoiceReport(query: InvoiceReportQuery) {
  const where = await finalizedIn(query)
  const finalizedView = (query.status ?? "finalized") === "finalized"
  const [rows, sums, cancelled] = await Promise.all([
    db.invoice.findMany({
      where,
      orderBy: [{ finalizedAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        invoiceNumber: true,
        type: true,
        status: true,
        finalizedAt: true,
        createdAt: true,
        paymentMethod: true,
        grandTotal: true,
        branchId: true,
        customer: { select: { name: true } },
        salesManager: { select: { name: true } },
        branch: { select: { name: true } },
      },
    }),
    db.invoice.aggregate({ where, _count: true, _sum: { subtotal: true, discountTotal: true, taxTotal: true, grandTotal: true } }),
    finalizedView
      ? db.invoice.aggregate({ where: { ...where, status: "cancelledAfterFinalized" }, _count: true, _sum: { grandTotal: true } })
      : null,
  ])
  return {
    rows: latestFirst(rows).map(({ customer, salesManager, branch, invoiceNumber, finalizedAt, createdAt, ...row }) => ({
      ...row,
      // A draft has no number yet.
      invoiceNumber: invoiceNumber ?? "",
      date: finalizedAt ?? createdAt,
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
    cancelled: cancelled && { invoices: cancelled._count, total: cancelled._sum.grandTotal ?? zero() },
  }
}

export async function invoiceReportDetails(query: InvoiceReportQuery) {
  const where = await finalizedIn(query)
  const party = { select: { name: true } } as const
  const invoices = await db.invoice.findMany({
    where,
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
  return latestFirst(invoices)
}

async function finalizedIn(query: InvoiceReportQuery) {
  const { from, to, branch, type, customer, salesManager, paymentMethod, minAmount, maxAmount } = query
  checkPeriod(from, to)
  checkAmountRange(minAmount, maxAmount)
  const { timezone } = await getSettings()
  // The two days' midnights in the company's timezone, worked out by the database like the other date filters.
  const [period] = await db.$queryRaw<{ start: Date; end: Date }[]>`
    SELECT (${from}::date::timestamp AT TIME ZONE ${timezone}) AS start,
           ((${to}::date + 1)::timestamp AT TIME ZONE ${timezone}) AS "end"`
  if (!period) throw new Error("The period could not be worked out")
  const where = {
    ...statusIn(query.status, period.start, period.end),
    isDeleted: false,
    ...(branch === undefined ? {} : { branchId: branch }),
    ...(type === undefined ? {} : { type }),
    ...(customer === undefined ? {} : { customerId: customer }),
    ...(salesManager === undefined ? {} : { salesManagerId: salesManager }),
    ...(paymentMethod === undefined ? {} : { paymentMethod }),
    ...(minAmount === undefined && maxAmount === undefined
      ? {}
      : { grandTotal: { ...(minAmount === undefined ? {} : { gte: minAmount }), ...(maxAmount === undefined ? {} : { lte: maxAmount }) } }),
  } satisfies Prisma.InvoiceWhereInput
  checkRowCount(await db.invoice.count({ where }))
  return where
}

// Every report lists the latest first, by the date the row shows (statusIn mixes finalizedAt and createdAt), then id.
function latestFirst<T extends { id: number; finalizedAt: Date | null; createdAt: Date }>(invoices: T[]) {
  const time = (invoice: T) => (invoice.finalizedAt ?? invoice.createdAt).getTime()
  return invoices.sort((a, b) => time(b) - time(a) || b.id - a.id)
}

function zero() {
  return new Prisma.Decimal(0)
}
