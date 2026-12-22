import { db } from "#core/db.js"
import { Prisma } from "#generated/prisma/client.js"
import { getSettings } from "#modules/admin/settings/settings.service.js"
import { checkAmountRange, checkLineCount, checkPeriod } from "./item-report.rules.js"
import type { ItemReportQuery } from "./item-report.schema.js"

export async function itemReport(query: ItemReportQuery) {
  const where = await linesIn(query)
  const [rows, sums] = await Promise.all([
    db.invoiceItem.findMany({
      where,
      orderBy: [{ invoice: { finalizedAt: "desc" } }, { invoiceId: "desc" }, { lineNo: "asc" }],
      select: {
        id: true,
        invoiceId: true,
        quantity: true,
        unitPrice: true,
        lineTotal: true,
        invoice: { select: { invoiceNumber: true, type: true, finalizedAt: true, customer: { select: { name: true } } } },
        product: { select: { sku: true, title: true } },
      },
    }),
    db.invoiceItem.aggregate({
      where,
      _count: true,
      _sum: { quantity: true, subtotal: true, discountAmount: true, taxAmount: true, lineTotal: true },
    }),
  ])
  return {
    rows: rows.map(({ invoice, product, ...row }) => ({
      ...row,
      // Always set on a finalized invoice; the fallbacks only satisfy the types.
      invoiceNumber: invoice.invoiceNumber ?? "",
      type: invoice.type,
      finalizedAt: invoice.finalizedAt ?? new Date(0),
      customerName: invoice.customer.name,
      sku: product.sku,
      productName: product.title,
    })),
    totals: {
      lines: sums._count,
      quantity: sums._sum.quantity ?? 0,
      subtotal: sums._sum.subtotal ?? zero(),
      discount: sums._sum.discountAmount ?? zero(),
      vat: sums._sum.taxAmount ?? zero(),
      total: sums._sum.lineTotal ?? zero(),
    },
  }
}

export async function itemReportDetails(query: ItemReportQuery) {
  const where = await linesIn(query)
  return db.invoiceItem.findMany({
    where,
    orderBy: [{ invoice: { finalizedAt: "desc" } }, { invoiceId: "desc" }, { lineNo: "asc" }],
    select: {
      description: true,
      quantity: true,
      unitCost: true,
      unitPrice: true,
      discountType: true,
      discountValue: true,
      subtotal: true,
      discountAmount: true,
      taxAmount: true,
      lineTotal: true,
      invoice: {
        select: {
          invoiceNumber: true,
          finalizedAt: true,
          customer: { select: { name: true } },
          salesManager: { select: { name: true } },
        },
      },
      product: { select: { sku: true, title: true, category: { select: { name: true } } } },
    },
  })
}

async function linesIn(query: ItemReportQuery) {
  const { from, to, branch, type, customer, salesManager, paymentMethod, product, category, minAmount, maxAmount } = query
  checkPeriod(from, to)
  checkAmountRange(minAmount, maxAmount)
  const { timezone } = await getSettings()
  // The two days' midnights in the company's timezone, worked out by the database like the other date filters.
  const [period] = await db.$queryRaw<{ start: Date; end: Date }[]>`
    SELECT (${from}::date::timestamp AT TIME ZONE ${timezone}) AS start,
           ((${to}::date + 1)::timestamp AT TIME ZONE ${timezone}) AS "end"`
  if (!period) throw new Error("The period could not be worked out")
  const where = {
    isDeleted: false,
    invoice: {
      status: "finalized",
      isDeleted: false,
      finalizedAt: { gte: period.start, lt: period.end },
      ...(branch === undefined ? {} : { branchId: branch }),
      ...(type === undefined ? {} : { type }),
      ...(customer === undefined ? {} : { customerId: customer }),
      ...(salesManager === undefined ? {} : { salesManagerId: salesManager }),
      ...(paymentMethod === undefined ? {} : { paymentMethod }),
    },
    ...(product === undefined ? {} : { productId: product }),
    ...(category === undefined ? {} : { product: { categoryId: category } }),
    ...(minAmount === undefined && maxAmount === undefined
      ? {}
      : { lineTotal: { ...(minAmount === undefined ? {} : { gte: minAmount }), ...(maxAmount === undefined ? {} : { lte: maxAmount }) } }),
  } satisfies Prisma.InvoiceItemWhereInput
  checkLineCount(await db.invoiceItem.count({ where }))
  return where
}

function zero() {
  return new Prisma.Decimal(0)
}
