import { BadRequestError } from "#http/errors.js"
import { MAX_DAYS, MAX_ROWS } from "./invoice-report.schema.js"

/** Refuses a period that is backwards or longer than the report answers fast. */
export function checkPeriod(from: string, to: string) {
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1
  if (days < 1) throw new BadRequestError("The first day must be on or before the last day.")
  if (days > MAX_DAYS) throw new BadRequestError("Choose a period of one year or less.")
}

/** Refuses a result too big to show or export. */
export function checkRowCount(count: number) {
  if (count > MAX_ROWS) {
    throw new BadRequestError(
      `This period has ${count.toLocaleString("en")} invoices, more than the ${MAX_ROWS.toLocaleString("en")} the report shows. Choose a shorter period or one branch.`,
    )
  }
}
