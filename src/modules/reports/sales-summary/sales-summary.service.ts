import { db } from "#core/db.js"
import { Prisma } from "#generated/prisma/client.js"
import { getSettings } from "#modules/admin/settings/settings.service.js"
import { averagePerDay, checkMonth, daysOf, MONTHS, monthsUpTo, percentChange, percentOf } from "./sales-summary.rules.js"
import type { SalesSummaryQuery } from "./sales-summary.schema.js"

type DayRow = { day: string; count: number; net: Prisma.Decimal; vat: Prisma.Decimal; total: Prisma.Decimal }

export async function salesSummary(query: SalesSummaryQuery) {
  const { timezone } = await getSettings()
  const [now] = await db.$queryRaw<{ today: string }[]>`SELECT to_char(now() AT TIME ZONE ${timezone}, 'YYYY-MM-DD') AS today`
  if (!now) throw new Error("Today could not be worked out")
  const month = query.month ?? now.today.slice(0, 7)
  checkMonth(month, now.today.slice(0, 7))

  // One month more than shown, so the oldest shown month has a change too.
  const months = monthsUpTo(month, MONTHS + 1)
  const start = Prisma.sql`((${months.at(-1)} || '-01')::date::timestamp AT TIME ZONE ${timezone})`
  const monthStart = Prisma.sql`((${month} || '-01')::date::timestamp AT TIME ZONE ${timezone})`
  const end = Prisma.sql`(((${month} || '-01')::date + interval '1 month')::timestamp AT TIME ZONE ${timezone})`
  const filters = Prisma.sql`i."isDeleted" = false AND i.type::text = ANY(${query.types})
    ${query.branchId === undefined ? Prisma.empty : Prisma.sql`AND i."branchId" = ${query.branchId}`}
    ${query.salesPersonId === undefined ? Prisma.empty : Prisma.sql`AND c."salesPersonId" = ${query.salesPersonId}`}`
  const sold = (from: Prisma.Sql) =>
    Prisma.sql`i.status IN ('finalized', 'cancelledAfterFinalized') AND i."finalizedAt" >= ${from} AND i."finalizedAt" < ${end}`
  const cancelled = (from: Prisma.Sql) =>
    Prisma.sql`i.status = 'cancelledAfterFinalized' AND i."cancelledAt" >= ${from} AND i."cancelledAt" < ${end}`
  const byDay = (date: string, when: Prisma.Sql) => db.$queryRaw<DayRow[]>`
    SELECT to_char(i.${Prisma.raw(`"${date}"`)} AT TIME ZONE ${timezone}, 'YYYY-MM-DD') AS day, count(*)::int AS count,
           sum(i."grandTotal" - i."taxTotal") AS net, sum(i."taxTotal") AS vat, sum(i."grandTotal") AS total
    FROM "Invoice" i JOIN "Customer" c ON c.id = i."customerId"
    WHERE ${filters} AND ${when}
    GROUP BY day`
  const signedNet = (net: Prisma.Sql) =>
    Prisma.sql`coalesce(sum(${net}) FILTER (WHERE ${sold(monthStart)}), 0) - coalesce(sum(${net}) FILTER (WHERE ${cancelled(monthStart)}), 0)`

  const [salesDays, cancelledDays, categories, customers] = await Promise.all([
    byDay("finalizedAt", sold(start)),
    byDay("cancelledAt", cancelled(start)),
    db.$queryRaw<{ name: string; net: Prisma.Decimal }[]>`
      SELECT coalesce(cat.name, 'No category') AS name, ${signedNet(Prisma.sql`it."lineTotal" - it."taxAmount"`)} AS net
      FROM "Invoice" i JOIN "Customer" c ON c.id = i."customerId"
      JOIN "InvoiceItem" it ON it."invoiceId" = i.id AND it."isDeleted" = false
      JOIN "Product" p ON p.id = it."productId" LEFT JOIN "Category" cat ON cat.id = p."categoryId"
      WHERE ${filters} AND ((${sold(monthStart)}) OR (${cancelled(monthStart)}))
      GROUP BY 1
      ORDER BY net DESC, name`,
    db.$queryRaw<{ id: string; name: string; salesPerson: string | null; net: Prisma.Decimal; invoiceCount: number }[]>`
      SELECT c.id, c.name, u.name AS "salesPerson", ${signedNet(Prisma.sql`i."grandTotal" - i."taxTotal"`)} AS net,
             (count(*) FILTER (WHERE ${sold(monthStart)}))::int AS "invoiceCount"
      FROM "Invoice" i JOIN "Customer" c ON c.id = i."customerId" LEFT JOIN "User" u ON u.id = c."salesPersonId"
      WHERE ${filters} AND ((${sold(monthStart)}) OR (${cancelled(monthStart)}))
      GROUP BY c.id, u.name
      ORDER BY net DESC, c.name
      LIMIT 10`,
  ])

  const monthRows = months.map((each) => {
    const sales = sumOf(salesDays.filter((row) => row.day.startsWith(each)))
    const cancels = sumOf(cancelledDays.filter((row) => row.day.startsWith(each)))
    return {
      month: each,
      invoiceCount: sales.count,
      cancelledCount: cancels.count,
      salesNet: sales.net,
      cancelledNet: cancels.net,
      net: sales.net.minus(cancels.net),
      vat: sales.vat.minus(cancels.vat),
      totalWithVat: sales.total.minus(cancels.total),
    }
  })
  const shown = monthRows.slice(0, MONTHS).map((row, index) => ({ ...row, changePercent: percentChange(row.net, monthRows[index + 1]!.net) }))
  const chosen = shown[0]!

  const daysIn = (each: string) =>
    daysOf(each, now.today).map((date) => {
      const sales = salesDays.find((row) => row.day === date)
      const cancels = cancelledDays.find((row) => row.day === date)
      return { date, salesNet: sales?.net ?? zero(), net: (sales?.net ?? zero()).minus(cancels?.net ?? zero()) }
    })
  const days = daysIn(month)
  const daysWithSales = days.filter((day) => !day.salesNet.isZero()).length
  const highestDay = daysWithSales === 0 ? null : days.reduce((best, day) => (day.net.gt(best.net) ? day : best))

  return {
    month,
    months: shown.map((row) => ({
      ...row,
      salesNet: money(row.salesNet),
      cancelledNet: money(row.cancelledNet),
      net: money(row.net),
      vat: money(row.vat),
      totalWithVat: money(row.totalWithVat),
      days: daysIn(row.month).map((day) => ({ date: day.date, net: money(day.net) })),
    })),
    totals: {
      net: money(chosen.net),
      vat: money(chosen.vat),
      totalWithVat: money(chosen.totalWithVat),
      invoiceCount: chosen.invoiceCount,
      cancelledCount: chosen.cancelledCount,
      cancelledNet: money(chosen.cancelledNet),
      growthPercent: chosen.changePercent,
      averagePerDay: money(averagePerDay(chosen.net, daysWithSales)),
      highestDay: highestDay && { date: highestDay.date, net: money(highestDay.net) },
      daysWithSales,
    },
    days: days.map((day) => ({ date: day.date, net: money(day.net) })),
    categories: categories.map((row) => ({ name: row.name, net: money(row.net), percentOfMonth: percentOf(row.net, chosen.net) })),
    customers: customers.map((row) => ({ ...row, net: money(row.net) })),
  }
}

function sumOf(rows: DayRow[]) {
  return rows.reduce(
    (sum, row) => ({ count: sum.count + row.count, net: sum.net.plus(row.net), vat: sum.vat.plus(row.vat), total: sum.total.plus(row.total) }),
    { count: 0, net: zero(), vat: zero(), total: zero() },
  )
}

function money(amount: Prisma.Decimal) {
  return amount.toFixed(2)
}

function zero() {
  return new Prisma.Decimal(0)
}
