import { Prisma } from "#generated/prisma/client.js"
import { BadRequestError } from "#http/errors.js"
import { MAX_DAYS, MAX_ROWS, type InvoiceReportQuery } from "./invoice-report.schema.js"

export function checkPeriod(from: string, to: string) {
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1
  if (days < 1) throw new BadRequestError("The first day must be on or before the last day.")
  if (days > MAX_DAYS) throw new BadRequestError("Choose a period of one year or less.")
}

export function checkRowCount(count: number) {
  if (count > MAX_ROWS) {
    throw new BadRequestError(
      `This period has ${count.toLocaleString("en")} invoices, more than the ${MAX_ROWS.toLocaleString("en")} the report shows. Choose a shorter period or one branch.`,
    )
  }
}

export function checkAmountRange(minAmount?: string, maxAmount?: string) {
  if (minAmount !== undefined && maxAmount !== undefined && new Prisma.Decimal(minAmount).gt(maxAmount)) {
    throw new BadRequestError("The lowest amount must be at most the highest amount.")
  }
}

// An invoice never finalized has no finalizedAt, so it is dated by createdAt.
export function statusIn(status: InvoiceReportQuery["status"] = "finalized", start: Date, end: Date) {
  const finalizedIn = { finalizedAt: { gte: start, lt: end } }
  const createdIn = { finalizedAt: null, createdAt: { gte: start, lt: end } }
  if (status === "all") return { OR: [finalizedIn, createdIn] } satisfies Prisma.InvoiceWhereInput
  return { status, ...(status === "finalized" || status === "cancelledAfterFinalized" ? finalizedIn : createdIn) } satisfies Prisma.InvoiceWhereInput
}
