import { db } from "#core/db.js"
import { Prisma } from "#generated/prisma/client.js"
import { getSettings } from "#modules/admin/settings/settings.service.js"
import { splitRevenue, type RevenueRow } from "./revenue.rules.js"

/** The database, or a transaction's client: these only read. */
type Reader = Pick<Prisma.TransactionClient, "$queryRaw">

export interface RevenueFilter {
  from: string // YYYY-MM-DD, the first day, in the company's timezone
  to: string // YYYY-MM-DD, the last day, included
  branchId?: number // the branch that made the invoices; all branches when left out
}

/**
 * The income from `from` to `to` (revenue.rules.ts says what each kind is). An invoice counts in the month it was
 * finalized, as its printed date. One cancelled after that still counts there, and its same stored amounts count as a
 * minus in the month it was cancelled, so a month's figures never change once it is over. Both days are in the company's
 * timezone. Drafts, invoices cancelled before finalizing and deleted invoices never count. The database sums the stored
 * amounts as they are: nothing is recalculated or rounded. `client` is a transaction's, for a caller (or a test) that
 * reads inside one.
 */
export async function revenue({ from, to, branchId }: RevenueFilter, client: Reader = db) {
  const { timezone } = await getSettings()
  const branch = branchId === undefined ? Prisma.empty : Prisma.sql`AND i."branchId" = ${branchId}`
  const start = Prisma.sql`(${from}::date::timestamp AT TIME ZONE ${timezone})`
  const end = Prisma.sql`((${to}::date + 1)::timestamp AT TIME ZONE ${timezone})`
  const rows = await client.$queryRaw<RevenueRow[]>`
    WITH counted AS (
      SELECT 'invoiced' AS side, i."finalizedAt" AS at, i.* FROM "Invoice" i
      WHERE i.status IN ('finalized', 'cancelledAfterFinalized') AND NOT i."isDeleted"
        AND i."finalizedAt" >= ${start} AND i."finalizedAt" < ${end} ${branch}
      UNION ALL
      SELECT 'cancelled' AS side, i."cancelledAt" AS at, i.* FROM "Invoice" i
      WHERE i.status = 'cancelledAfterFinalized' AND NOT i."isDeleted"
        AND i."cancelledAt" >= ${start} AND i."cancelledAt" < ${end} ${branch}
    )
    SELECT to_char(i.at AT TIME ZONE ${timezone}, 'YYYY-MM') AS month, i.side, i.type::text AS type,
           COUNT(*)::int AS invoices,
           SUM(i.subtotal - i."discountTotal") AS net, SUM(i."taxTotal") AS vat, SUM(i."grandTotal") AS gross,
           COUNT(p.net)::int AS "partsInvoices",
           COALESCE(SUM(p.net), 0) AS "partsNet", COALESCE(SUM(p.vat), 0) AS "partsVat", COALESCE(SUM(p.gross), 0) AS "partsGross"
    FROM counted i
    LEFT JOIN LATERAL (
      SELECT SUM(l.subtotal - l."discountAmount") AS net, SUM(l."taxAmount") AS vat, SUM(l."lineTotal") AS gross
      FROM "InvoiceItem" l
      WHERE i.type = 'service' AND l."invoiceId" = i.id AND NOT l."isDeleted"
      HAVING COUNT(*) > 0
    ) p ON true
    GROUP BY 1, 2, 3`
  return splitRevenue(rows)
}

export interface InvoiceAmountProblem {
  invoiceId: number
  number: string // the final number, else the draft's
  problem: string
}

/**
 * The invoices whose stored amounts don't add up: the total isn't subtotal − discount + VAT, a line's total isn't its
 * own, the subtotal, discount or VAT isn't the sum of the lines (plus the service charge and its VAT, on repair and
 * warranty claims' invoices), or one without lines holds more than its charge. Empty when every amount is right.
 * `invoiceIds` limits the check to those invoices.
 */
export async function checkInvoiceAmounts(invoiceIds?: readonly number[], client: Reader = db): Promise<InvoiceAmountProblem[]> {
  const only = invoiceIds?.length ? Prisma.sql`AND i.id IN (${Prisma.join(invoiceIds)})` : Prisma.empty
  const onlyLines = invoiceIds?.length ? Prisma.sql`AND l."invoiceId" IN (${Prisma.join(invoiceIds)})` : Prisma.empty
  const rows = await client.$queryRaw<{ invoiceId: number; number: string; problem: string }[]>`
    WITH lines AS (
      SELECT l."invoiceId", SUM(l.subtotal) AS subtotal, SUM(l."discountAmount") AS discount,
             SUM(l."taxAmount") AS tax,
             COUNT(*) FILTER (WHERE l."lineTotal" <> l.subtotal - l."discountAmount" + l."taxAmount") AS "badLines"
      FROM "InvoiceItem" l
      WHERE NOT l."isDeleted" ${onlyLines}
      GROUP BY l."invoiceId"
    ),
    checked AS (
      SELECT i.id, COALESCE(i."invoiceNumber", i."draftNumber") AS number, i.subtotal, i."discountTotal", i."taxTotal",
             i."grandTotal", COALESCE(i."serviceCharge", 0.00) AS charge,
             COALESCE(ROUND(i."serviceCharge" * i."serviceTaxRate" / 100, 2), 0.00) AS "chargeTax",
             COALESCE(l.subtotal, 0.00) AS "linesSubtotal", COALESCE(l.discount, 0.00) AS "linesDiscount",
             COALESCE(l.tax, 0.00) AS "linesTax", COALESCE(l."badLines", 0) AS "badLines"
      FROM "Invoice" i
      LEFT JOIN lines l ON l."invoiceId" = i.id
      WHERE NOT i."isDeleted" ${only}
    )
    SELECT id AS "invoiceId", number, problem FROM checked, LATERAL (VALUES
      (CASE WHEN "grandTotal" <> subtotal - "discountTotal" + "taxTotal"
        THEN 'total ' || "grandTotal" || ', but subtotal − discount + VAT is ' || (subtotal - "discountTotal" + "taxTotal") END),
      (CASE WHEN "badLines" > 0 THEN "badLines" || ' line(s) whose total isn''t subtotal − discount + VAT' END),
      (CASE WHEN subtotal <> "linesSubtotal" + charge
        THEN 'subtotal ' || subtotal || ', but its lines and charge come to ' || ("linesSubtotal" + charge) END),
      (CASE WHEN "discountTotal" <> "linesDiscount"
        THEN 'discount ' || "discountTotal" || ', but its lines'' discounts come to ' || "linesDiscount" END),
      (CASE WHEN "taxTotal" <> "linesTax" + "chargeTax"
        THEN 'VAT ' || "taxTotal" || ', but its lines'' and charge''s VAT come to ' || ("linesTax" + "chargeTax") END)
    ) AS found(problem)
    WHERE problem IS NOT NULL
    ORDER BY id`
  return rows
}
