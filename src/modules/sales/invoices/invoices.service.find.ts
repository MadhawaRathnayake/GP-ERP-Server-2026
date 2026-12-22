import { Prisma } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { ForbiddenError } from "#http/errors.js"
import type { PermissionKey } from "#security/permissions.js"
import { getSettings } from "#modules/admin/settings/settings.service.js"
import { containsPattern, exactPattern } from "#modules/sales/sales-overview/sales-overview.rules.search.js"
import type { FindInvoicesQuery } from "./invoices.schema.js"

// Finding the invoice an item was sold on, from whatever the customer remembers: a serial, any document number of the
// sale, their name or phone, the product, the day or the amount. Every detail given must match. Only finalized
// invoices of a sale, or of a warranty claim (its replacement unit was given on it, D24), newest first; a repair invoice
// sold nothing. Used by the screens that take an item back (repair received notes; later troubleshoots).
//
// Like the sales overview's search (sales-overview.service.query.ts), each detail is a few small SELECTs joined with UNION, so each
// can use its own index (trigram indexes for ILIKE, 20261207090000_find_invoice_indexes).

/**
 * Who may search: anyone who can see invoices, and anyone working on a screen that takes an item back. A screen that
 * starts using the finder adds its permission here.
 */
export const FIND_INVOICE_PERMISSIONS: readonly PermissionKey[] = [
  "INVOICES.VIEW",
  "REPAIR_RECEIVED_NOTES.CREATE",
  "REPAIR_RECEIVED_NOTES.EDIT",
  "TROUBLESHOOTS.CREATE",
  "TROUBLESHOOTS.EDIT",
]

/** 403 unless the user has one of FIND_INVOICE_PERMISSIONS. */
export function assertMayFindInvoices(permissions: readonly string[]) {
  if (!FIND_INVOICE_PERMISSIONS.some((key) => permissions.includes(key))) throw new ForbiddenError(FIND_INVOICE_PERMISSIONS.join(" or "))
}

/** A line shows at most this many units, the matched ones first, so an invoice of 500 panels stays a small card. */
const UNITS_SHOWN = 10

export async function findInvoices(query: FindInvoicesQuery) {
  const { timezone } = await getSettings()
  const numberPatterns = [
    ...(query.reference ? [exactPattern(query.reference)] : []),
    ...(query.number ? [containsPattern(query.number)] : []),
  ]
  const found = await db.$queryRaw<{ id: number; total: number }[]>`
    SELECT i."id", count(*) OVER ()::int AS "total"
    FROM "Invoice" AS i
    WHERE ${Prisma.join(conditions(query, numberPatterns, timezone), " AND ")}
    ORDER BY i."finalizedAt" DESC NULLS LAST, i."id" DESC
    LIMIT ${query.limit}`
  const ids = found.map((row) => row.id)
  if (ids.length === 0) return { invoices: [], total: 0 }

  const [invoices, units, matchedIds] = await Promise.all([
    db.invoice.findMany({ where: { id: { in: ids } }, include: invoiceInclude }),
    db.serialItem.findMany({
      where: { invoiceId: { in: ids }, isDeleted: false },
      select: { id: true, invoiceId: true, productId: true, serialNumber: true },
      orderBy: { serialNumber: "asc" },
    }),
    matchedUnitIds(ids, numberPatterns),
  ])
  const byId = new Map(invoices.map((invoice) => [invoice.id, invoice]))
  return {
    // In the search's order, which findMany doesn't keep.
    invoices: ids.flatMap((id) => {
      const invoice = byId.get(id)
      return invoice ? [toFoundInvoice(invoice, units, matchedIds)] : []
    }),
    total: found[0]!.total,
  }
}

const invoiceInclude = {
  customer: { select: { id: true, code: true, name: true, phones: true } },
  salesOrder: { select: { id: true, orderNumber: true } },
  warrantyClaim: { select: { id: true, troubleshootNumber: true } },
  quotation: { select: { id: true, quotationNumber: true } },
  deliveryNotes: { orderBy: { id: "desc" }, take: 1, select: { id: true, deliveryNoteNumber: true, status: true, issuedAt: true } },
  items: { where: { isDeleted: false }, orderBy: { lineNo: "asc" }, include: { product: { select: { sku: true, title: true } } } },
} satisfies Prisma.InvoiceInclude

type FoundRow = Prisma.InvoiceGetPayload<{ include: typeof invoiceInclude }>
type SoldUnit = { id: number; invoiceId: number | null; productId: string; serialNumber: string }

/** The WHERE conditions on `i` (the invoice), one per detail given. */
function conditions({ customer, product, from, to, amount }: FindInvoicesQuery, numberPatterns: string[], timezone: string) {
  const where = [
    Prisma.sql`i."status" = 'finalized'`,
    // A sale's invoice has its sales order; a warranty claim's has its claim; a repair invoice has neither.
    Prisma.sql`(i."salesOrderId" IS NOT NULL OR i."warrantyClaimId" IS NOT NULL)`,
    Prisma.sql`NOT i."isDeleted"`,
  ]
  for (const pattern of numberPatterns) where.push(Prisma.sql`i."id" IN (${invoicesWithNumber(pattern)})`)
  if (customer) where.push(Prisma.sql`i."customerId" IN (${customersMatching(customer)})`)
  if (product) {
    const pattern = containsPattern(product)
    where.push(Prisma.sql`i."id" IN (
      SELECT "invoiceId" FROM "InvoiceItem"
      WHERE NOT "isDeleted" AND "productId" IN (SELECT "id" FROM "Product" WHERE "title" ILIKE ${pattern} OR "sku" ILIKE ${pattern}))`)
  }
  // From the first day's midnight to the midnight after the last day, in the company's timezone (as the overviews do).
  if (from) where.push(Prisma.sql`i."finalizedAt" >= (${isoDay(from)}::date::timestamp AT TIME ZONE ${timezone})`)
  if (to) where.push(Prisma.sql`i."finalizedAt" < ((${isoDay(to)}::date + 1)::timestamp AT TIME ZONE ${timezone})`)
  if (amount) where.push(Prisma.sql`i."grandTotal" = ${amount}::numeric`)
  return where
}

/**
 * The invoices with a number matching the ILIKE pattern: their own, their quotation's, sales order's or delivery note's,
 * or the serial or pallet of a unit sold on them, or one of its accessories' serials.
 */
function invoicesWithNumber(pattern: string) {
  return Prisma.join(
    [
      Prisma.sql`SELECT "id" FROM "Invoice" WHERE "invoiceNumber" ILIKE ${pattern}`,
      Prisma.sql`SELECT i."id" FROM "Invoice" AS i JOIN "Quotation" AS q ON q."id" = i."quotationId" WHERE q."quotationNumber" ILIKE ${pattern}`,
      Prisma.sql`SELECT i."id" FROM "Invoice" AS i JOIN "SalesOrder" AS so ON so."id" = i."salesOrderId" WHERE so."orderNumber" ILIKE ${pattern}`,
      Prisma.sql`SELECT "invoiceId" FROM "DeliveryNote" WHERE "deliveryNoteNumber" ILIKE ${pattern}`,
      Prisma.sql`SELECT "invoiceId" FROM "SerialItem" WHERE NOT "isDeleted" AND "serialNumber" ILIKE ${pattern}`,
      Prisma.sql`SELECT "invoiceId" FROM "SerialItem" WHERE NOT "isDeleted" AND "palletNumber" ILIKE ${pattern}`,
      Prisma.sql`
        SELECT s."invoiceId" FROM "SerialItemAccessory" AS a JOIN "SerialItem" AS s ON s."id" = a."serialItemId"
        WHERE NOT a."isDeleted" AND a."serialNumber" ILIKE ${pattern}`,
    ],
    " UNION ",
  )
}

/** The customers whose name or code contains the text, or (when it reads as a phone number) with that phone. */
function customersMatching(text: string) {
  const pattern = containsPattern(text)
  const selects = [Prisma.sql`SELECT "id" FROM "Customer" WHERE "name" ILIKE ${pattern} OR "code" ILIKE ${pattern}`]
  const phone = phoneDigits(text)
  // Customers are master data (a few thousand), so looking through every phone is cheap.
  if (phone) {
    selects.push(Prisma.sql`
      SELECT "id" FROM "Customer"
      WHERE EXISTS (SELECT 1 FROM unnest("phones" || "contactPhones") AS p WHERE p LIKE ${containsPattern(phone)})`)
  }
  return Prisma.join(selects, " UNION ")
}

/** The units on these invoices whose serial, pallet or an accessory's serial matches one of the patterns. */
async function matchedUnitIds(invoiceIds: number[], patterns: string[]) {
  if (patterns.length === 0) return new Set<number>()
  const matches = patterns.map(
    (pattern) => Prisma.sql`(
      s."serialNumber" ILIKE ${pattern} OR s."palletNumber" ILIKE ${pattern}
      OR EXISTS (SELECT 1 FROM "SerialItemAccessory" AS a WHERE a."serialItemId" = s."id" AND NOT a."isDeleted" AND a."serialNumber" ILIKE ${pattern}))`,
  )
  const rows = await db.$queryRaw<{ id: number }[]>`
    SELECT s."id" FROM "SerialItem" AS s
    WHERE s."invoiceId" = ANY(${invoiceIds}::int[]) AND NOT s."isDeleted" AND (${Prisma.join(matches, " OR ")})`
  return new Set(rows.map((row) => row.id))
}

/**
 * The invoice as the finder shows it. A product's units go on its first line: a product is normally on one line, and a
 * unit doesn't record which of two lines of the same product it was sold on.
 */
function toFoundInvoice({ items, deliveryNotes, ...invoice }: FoundRow, units: SoldUnit[], matchedIds: Set<number>) {
  const ownUnits = units.filter((unit) => unit.invoiceId === invoice.id)
  const firstLineOf = new Map<string, number>()
  for (const item of items) if (!firstLineOf.has(item.productId)) firstLineOf.set(item.productId, item.id)

  return {
    ...invoice,
    deliveryNote: deliveryNotes[0] ?? null,
    lines: items.map((item) => {
      const lineUnits = firstLineOf.get(item.productId) === item.id ? ownUnits.filter((unit) => unit.productId === item.productId) : []
      const matched = lineUnits.filter((unit) => matchedIds.has(unit.id))
      const others = lineUnits.filter((unit) => !matchedIds.has(unit.id))
      return {
        ...item,
        unitCount: lineUnits.length,
        matchedCount: matched.length,
        units: [
          ...matched.map((unit) => ({ id: unit.id, serialNumber: unit.serialNumber, matched: true })),
          ...others.map((unit) => ({ id: unit.id, serialNumber: unit.serialNumber, matched: false })),
        ].slice(0, UNITS_SHOWN),
      }
    }),
  }
}

/**
 * A phone number's significant digits, when the text reads as one: Sri Lankan numbers are saved as 0771234567,
 * 771234567 or 94771234567, so the trunk 0 or the 94 is dropped and the rest is matched anywhere in a saved number.
 * null for text that isn't a phone number, or has fewer than 6 digits (too short to mean one customer).
 */
export function phoneDigits(text: string) {
  if (!/^[\d\s+()-]+$/.test(text)) return null
  const digits = text.replace(/\D/g, "").replace(/^94(?=\d{9}$)/, "").replace(/^0/, "")
  return digits.length >= 6 ? digits : null
}

const isoDay = (day: Date) => day.toISOString().slice(0, 10)
