import { Prisma } from "#generated/prisma/client.js"
import { BadRequestError } from "#http/errors.js"
import { MAX_DAYS, MAX_LINES } from "./item-report.schema.js"

export function checkPeriod(from: string, to: string) {
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1
  if (days < 1) throw new BadRequestError("The first day must be on or before the last day.")
  if (days > MAX_DAYS) throw new BadRequestError("Choose a period of one year or less.")
}

export function checkLineCount(count: number) {
  if (count > MAX_LINES) {
    throw new BadRequestError(
      `This period has ${count.toLocaleString("en")} invoice lines, more than the ${MAX_LINES.toLocaleString("en")} the report shows. Choose a shorter period or one branch.`,
    )
  }
}

export function checkAmountRange(minAmount?: string, maxAmount?: string) {
  if (minAmount !== undefined && maxAmount !== undefined && new Prisma.Decimal(minAmount).gt(maxAmount)) {
    throw new BadRequestError("The lowest amount must be at most the highest amount.")
  }
}
