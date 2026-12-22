import { Prisma } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { containsPattern, type OrderSearch } from "./sales-overview.rules.search.js"

// The overview's filtering, searching and sorting, which Prisma can't express: sorting by a related document's date,
// and one search across every document of an order. This SQL returns only the ids of one page; the service then loads
// those orders through Prisma. Every value is a parameter (Prisma.sql), never spliced into the text.

export type SalesOrderSort = "order" | "quotation" | "invoice" | "deliveryNote"
export type SalesOrderShow = "all" | "invoiced" | "delivery"

export interface SalesOrderFilter {
  search: OrderSearch | null
  sort: SalesOrderSort
  show: SalesOrderShow
  branchId: number | undefined // undefined = every branch
  timezone: string // the company's, for "a document on this day"
}

// Newest first, the orders without that document last; the order id breaks ties, so paging is stable.
const ORDER_BY: Record<SalesOrderSort, Prisma.Sql> = {
  order: Prisma.sql`so."id" DESC`,
  quotation: Prisma.sql`q."quotationDate" DESC NULLS LAST, so."id" DESC`,
  invoice: Prisma.sql`COALESCE(inv."finalizedAt", inv."createdAt") DESC NULLS LAST, so."id" DESC`,
  deliveryNote: Prisma.sql`COALESCE(dn."issuedAt", dn."createdAt") DESC NULLS LAST, so."id" DESC`,
}

/** The ids of one page of orders, in display order. */
export async function findSalesOrderIds(filter: SalesOrderFilter, page: { skip: number; take: number }) {
  const rows = await db.$queryRaw<{ id: number }[]>`
    SELECT so."id" ${from(filter.sort === "invoice" || filter.sort === "deliveryNote" || filter.show !== "all")}
    ${where(filter)}
    ORDER BY ${ORDER_BY[filter.sort]}
    LIMIT ${page.take} OFFSET ${page.skip}`
  return rows.map((row) => row.id)
}

export async function countSalesOrders(filter: SalesOrderFilter) {
  const [row] = await db.$queryRaw<{ total: number }[]>`
    SELECT COUNT(*)::int AS total ${from(filter.show !== "all")}
    ${where(filter)}`
  return row?.total ?? 0
}

// The order and its quotation, and when a sort or filter needs them, its current invoice and that invoice's latest
// delivery note (a cancelled draft note can be followed by a new one). The current invoice is the live one, else the latest cancelled one: currentInvoice() in
// sales-overview.rules.lifecycle.ts picks it the same way. Joining the invoice only when needed keeps the default list (newest
// orders first) a plain walk down the primary key.
function from(withInvoice: boolean) {
  const invoiceJoin = withInvoice
    ? Prisma.sql`
      LEFT JOIN LATERAL (
        SELECT i."id", i."status", i."createdAt", i."finalizedAt"
        FROM "Invoice" AS i
        WHERE i."salesOrderId" = so."id" AND NOT i."isDeleted"
        ORDER BY i."status" IN ('cancelled', 'cancelledAfterPrepared', 'cancelledAfterFinalized'), i."id" DESC
        LIMIT 1
      ) AS inv ON TRUE
      LEFT JOIN LATERAL (
        SELECT d."status", d."issuedAt", d."createdAt"
        FROM "DeliveryNote" AS d
        WHERE d."invoiceId" = inv."id" AND NOT d."isDeleted"
        ORDER BY d."id" DESC
        LIMIT 1
      ) AS dn ON TRUE`
    : Prisma.empty
  return Prisma.sql`
    FROM "SalesOrder" AS so
    LEFT JOIN "Quotation" AS q ON q."salesOrderId" = so."id"
    ${invoiceJoin}`
}

function where({ search, show, branchId, timezone }: SalesOrderFilter) {
  const conditions = [
    Prisma.sql`NOT so."isDeleted"`,
    // An order whose quotation is deleted is gone from the overview until the quotation is restored.
    Prisma.sql`(q."id" IS NULL OR NOT q."isDeleted")`,
  ]
  if (branchId !== undefined) conditions.push(Prisma.sql`so."branchId" = ${branchId}`)
  if (show === "invoiced") conditions.push(Prisma.sql`inv."status" = 'finalized'`)
  if (show === "delivery") conditions.push(Prisma.sql`dn."status" IN ('draft', 'issued', 'delivered')`)
  if (search) conditions.push(Prisma.sql`so."id" IN (${matchingOrderIds(search, timezone)})`)
  return Prisma.sql`WHERE ${Prisma.join(conditions, " AND ")}`
}

// The ids of the orders any of whose documents match. One small SELECT per column, joined with UNION, so each can use
// its own index (the trigram indexes of 20261123090100_overview_search_indexes and Customer's); one big OR across the
// joined tables couldn't use any of them. Every invoice counts, cancelled ones too, so an old number still finds its order.
function matchingOrderIds({ text, days, amount }: OrderSearch, timezone: string) {
  const pattern = containsPattern(text)
  const selects = [
    Prisma.sql`SELECT "id" FROM "SalesOrder" WHERE "orderNumber" ILIKE ${pattern}`,
    Prisma.sql`SELECT "salesOrderId" FROM "Quotation" WHERE "quotationNumber" ILIKE ${pattern}`,
    Prisma.sql`SELECT "salesOrderId" FROM "Invoice" WHERE "invoiceNumber" ILIKE ${pattern} OR "draftNumber" ILIKE ${pattern}`,
    Prisma.sql`SELECT "salesOrderId" FROM "Invoice" WHERE "paymentDetails" ILIKE ${pattern}`, // cheque number, bank
    Prisma.sql`
      SELECT i."salesOrderId" FROM "DeliveryNote" AS d JOIN "Invoice" AS i ON i."id" = d."invoiceId"
      WHERE d."deliveryNoteNumber" ILIKE ${pattern}`,
    // The customer and the sales manager: a quotation's invoices copy them, and a direct invoice has its own.
    Prisma.sql`
      SELECT q."salesOrderId" FROM "Quotation" AS q JOIN "Customer" AS c ON c."id" = q."customerId"
      WHERE c."name" ILIKE ${pattern} OR c."code" ILIKE ${pattern}`,
    Prisma.sql`
      SELECT i."salesOrderId" FROM "Invoice" AS i JOIN "Customer" AS c ON c."id" = i."customerId"
      WHERE i."quotationId" IS NULL AND (c."name" ILIKE ${pattern} OR c."code" ILIKE ${pattern})`,
    Prisma.sql`
      SELECT q."salesOrderId" FROM "Quotation" AS q JOIN "User" AS u ON u."id" = q."salesManagerId"
      WHERE u."name" ILIKE ${pattern}`,
    Prisma.sql`
      SELECT i."salesOrderId" FROM "Invoice" AS i JOIN "User" AS u ON u."id" = i."salesManagerId"
      WHERE i."quotationId" IS NULL AND u."name" ILIKE ${pattern}`,
  ]
  if (days) {
    // Timestamps are compared from the first day's midnight to the midnight after the last day, in the company's
    // timezone, so a range query on the column's index works.
    const start = Prisma.sql`(${days.first}::date::timestamp AT TIME ZONE ${timezone})`
    const end = Prisma.sql`((${days.last}::date + 1)::timestamp AT TIME ZONE ${timezone})`
    selects.push(
      Prisma.sql`SELECT "id" FROM "SalesOrder" WHERE "createdAt" >= ${start} AND "createdAt" < ${end}`,
      Prisma.sql`SELECT "salesOrderId" FROM "Quotation" WHERE "quotationDate" BETWEEN ${days.first}::date AND ${days.last}::date`,
      Prisma.sql`SELECT "salesOrderId" FROM "Invoice" WHERE "finalizedAt" >= ${start} AND "finalizedAt" < ${end}`,
      Prisma.sql`
        SELECT i."salesOrderId" FROM "DeliveryNote" AS d JOIN "Invoice" AS i ON i."id" = d."invoiceId"
        WHERE d."issuedAt" >= ${start} AND d."issuedAt" < ${end}`,
    )
  }
  if (amount !== null) {
    selects.push(
      Prisma.sql`SELECT "salesOrderId" FROM "Quotation" WHERE "grandTotal" = ${amount}`,
      Prisma.sql`SELECT "salesOrderId" FROM "Invoice" WHERE "grandTotal" = ${amount}`,
    )
  }
  return Prisma.join(selects, " UNION ")
}
