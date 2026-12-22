import { db } from "#core/db.js"
import { Prisma } from "#generated/prisma/client.js"
import { cancelledInvoiceStatuses } from "#modules/sales/invoices/invoices.rules.js"
import { checkAmountRange, checkPeriod, checkRowCount } from "./quotation-report.rules.js"
import type { QuotationReportQuery } from "./quotation-report.schema.js"

export async function quotationReport(query: QuotationReportQuery) {
  const where = await datedIn(query)
  const [rows, sums, statuses] = await Promise.all([
    db.quotation.findMany({
      where,
      orderBy: [{ quotationDate: "desc" }, { id: "desc" }],
      select: {
        id: true,
        quotationNumber: true,
        quotationDate: true,
        validUntil: true,
        status: true,
        grandTotal: true,
        branchId: true,
        customer: { select: { name: true } },
        salesManager: { select: { name: true } },
        branch: { select: { name: true } },
      },
    }),
    db.quotation.aggregate({ where, _count: true, _sum: { subtotal: true, discountTotal: true, taxTotal: true, grandTotal: true } }),
    db.quotation.groupBy({ by: ["status"], where, _count: true, orderBy: { status: "asc" } }),
  ])
  return {
    rows: rows.map(({ customer, salesManager, branch, ...row }) => ({
      ...row,
      customerName: customer.name,
      salesManagerName: salesManager.name,
      branchName: branch.name,
    })),
    totals: {
      quotations: sums._count,
      subtotal: sums._sum.subtotal ?? zero(),
      discount: sums._sum.discountTotal ?? zero(),
      vat: sums._sum.taxTotal ?? zero(),
      total: sums._sum.grandTotal ?? zero(),
    },
    statuses: statuses.map((group) => ({ status: group.status, quotations: group._count })),
  }
}

export async function quotationReportDetails(query: QuotationReportQuery) {
  const where = await datedIn(query)
  const party = { select: { name: true } } as const
  return db.quotation.findMany({
    where,
    orderBy: [{ quotationDate: "desc" }, { id: "desc" }],
    include: {
      customer: { select: { code: true, name: true, phones: true, email: true, contactPerson: true, vatNumber: true } },
      salesManager: party,
      confirmedBy: party,
      canceller: party,
      creator: party,
      branch: party,
      // The invoice made from it, if any (at most one isn't cancelled).
      invoices: {
        where: { isDeleted: false, status: { notIn: cancelledInvoiceStatuses } },
        select: { invoiceNumber: true },
        take: 1,
      },
      items: {
        where: { isDeleted: false },
        orderBy: { lineNo: "asc" },
        include: { product: { select: { sku: true } } },
      },
    },
  })
}

async function datedIn(query: QuotationReportQuery) {
  const { from, to, branch, status, customer, salesManager, minAmount, maxAmount } = query
  checkPeriod(from, to)
  checkAmountRange(minAmount, maxAmount)
  const where = {
    isDeleted: false,
    quotationDate: { gte: new Date(from), lte: new Date(to) },
    ...(branch === undefined ? {} : { branchId: branch }),
    ...(status === undefined ? {} : { status }),
    ...(customer === undefined ? {} : { customerId: customer }),
    ...(salesManager === undefined ? {} : { salesManagerId: salesManager }),
    ...(minAmount === undefined && maxAmount === undefined
      ? {}
      : { grandTotal: { ...(minAmount === undefined ? {} : { gte: minAmount }), ...(maxAmount === undefined ? {} : { lte: maxAmount }) } }),
  } satisfies Prisma.QuotationWhereInput
  checkRowCount(await db.quotation.count({ where }))
  return where
}

function zero() {
  return new Prisma.Decimal(0)
}
