import { Prisma } from "#generated/prisma/client.js"
import { BadRequestError } from "#http/errors.js"

export const MONTHS = 6

export function checkMonth(month: string, currentMonth: string) {
  if (month > currentMonth) throw new BadRequestError("Choose this month or an earlier one.")
}

export function monthsUpTo(month: string, count: number) {
  const [year, monthNo] = month.split("-").map(Number) as [number, number]
  return Array.from({ length: count }, (_, back) => new Date(Date.UTC(year, monthNo - 1 - back, 1)).toISOString().slice(0, 7))
}

export function daysOf(month: string, today: string) {
  const days: string[] = []
  for (const day = new Date(`${month}-01T00:00:00Z`); day.toISOString().startsWith(month); day.setUTCDate(day.getUTCDate() + 1)) {
    const date = day.toISOString().slice(0, 10)
    if (date > today) break
    days.push(date)
  }
  return days
}

export function percentChange(now: Prisma.Decimal, before: Prisma.Decimal) {
  if (before.isZero()) return null
  return now.minus(before).div(before.abs()).times(100).toFixed(1)
}

export function percentOf(part: Prisma.Decimal, whole: Prisma.Decimal) {
  if (whole.isZero()) return null
  return part.div(whole).times(100).toFixed(1)
}

export function averagePerDay(net: Prisma.Decimal, daysWithSales: number) {
  return daysWithSales === 0 ? new Prisma.Decimal(0) : net.div(daysWithSales)
}
