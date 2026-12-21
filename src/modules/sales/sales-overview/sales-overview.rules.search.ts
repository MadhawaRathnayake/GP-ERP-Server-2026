// What the one search box of an overview can mean (the sales overview, and the purchase overview in
// modules/procurement/purchase-overview). The text is always matched against document numbers and names; when it also reads as a
// day, a month or an amount, orders with a document on that day or with that total match too. Pure: no database.

/** Days in the company's calendar, as ISO dates ("2026-11-19"), both included. */
export interface DayRange {
  first: string
  last: string
}

export interface OrderSearch {
  text: string
  days: DayRange | null
  amount: number | null
}

/** null when there is nothing to search for. */
export function parseOrderSearch(input: string | undefined): OrderSearch | null {
  const text = input?.trim() ?? ""
  if (!text) return null
  return { text, days: dayRangeOf(text), amount: amountOf(text) }
}

/** The text as a case-insensitive "contains" pattern for ILIKE, with its own % and _ matched literally. */
export function containsPattern(text: string) {
  return `%${exactPattern(text)}%`
}

/** The text as a case-insensitive "equals" pattern for ILIKE: no wildcards, so it can use the same trigram indexes. */
export function exactPattern(text: string) {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`)
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"]

// The ways a person types a day or month here: ISO (2026-11-19, 2026-11), day first as in Sri Lanka (19/11/2026,
// 19-11-2026, 19.11.2026, 11/2026), and the app's own date display in either order (19 Nov 2026, Nov 19, 2026, Nov 2026).
// A year alone isn't read as a date: it would match nearly everything.
function dayRangeOf(text: string): DayRange | null {
  const t = text.toLowerCase().replace(/,/g, " ").replace(/\s+/g, " ").trim()
  let m: RegExpExecArray | null
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t))) return day(+m[1]!, +m[2]!, +m[3]!)
  if ((m = /^(\d{4})-(\d{1,2})$/.exec(t))) return month(+m[1]!, +m[2]!)
  if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t))) return day(+m[3]!, +m[2]!, +m[1]!)
  if ((m = /^(\d{1,2})[/.-](\d{4})$/.exec(t))) return month(+m[2]!, +m[1]!)
  if ((m = /^(\d{1,2}) ([a-z]+) (\d{4})$/.exec(t))) return day(+m[3]!, monthNumber(m[2]!), +m[1]!)
  if ((m = /^([a-z]+) (\d{1,2}) (\d{4})$/.exec(t))) return day(+m[3]!, monthNumber(m[1]!), +m[2]!)
  if ((m = /^([a-z]+) (\d{4})$/.exec(t))) return month(+m[2]!, monthNumber(m[1]!))
  return null
}

/** 1–12 for a month name or its start of at least 3 letters ("nov", "novem"); 0 otherwise. */
function monthNumber(name: string) {
  return name.length >= 3 ? MONTHS.findIndex((full) => full.startsWith(name)) + 1 : 0
}

const iso = (date: Date) => date.toISOString().slice(0, 10)

function day(year: number, monthNo: number, dayNo: number): DayRange | null {
  const date = new Date(Date.UTC(year, monthNo - 1, dayNo))
  // Date.UTC rolls 31/02 over into March; such a day doesn't exist.
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== monthNo - 1 || date.getUTCDate() !== dayNo) return null
  return { first: iso(date), last: iso(date) }
}

function month(year: number, monthNo: number): DayRange | null {
  if (monthNo < 1 || monthNo > 12 || year < 1900) return null
  return { first: iso(new Date(Date.UTC(year, monthNo - 1, 1))), last: iso(new Date(Date.UTC(year, monthNo, 0))) }
}

// Money as typed or copied from the screen: "245000", "245,000.50", "Rs 245,000", "LKR 245000.00".
function amountOf(text: string): number | null {
  const plain = text.replace(/^(rs\.?|lkr)\s*/i, "").replace(/,/g, "")
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(plain)) return null
  return Number(plain)
}
