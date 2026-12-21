import { Prisma } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { containsPattern, type OrderSearch } from "#modules/sales/sales-overview/sales-overview.rules.search.js"

// The purchase overview's filtering, searching and sorting, as in modules/sales/sales-overview: this SQL returns only the ids of
// one page; the service then loads those orders through Prisma. Every value is a parameter (Prisma.sql).
// An order is an internal requisition: its purchase order (local only; unique per requisition) and its GRN (one that
// isn't deleted per requisition, index "GoodsReceivedNote_one_per_requisition") join one-to-one.

export type ProcurementOrderSort = "requisition" | "purchaseOrder" | "receipt"
export type ProcurementOrderShow = "all" | "ordered" | "received"

export interface ProcurementOrderFilter {
  search: OrderSearch | null
  sort: ProcurementOrderSort
  show: ProcurementOrderShow
  branchId: number | undefined // undefined = every branch
  timezone: string // the company's, for "a requisition made on this day"
}

// Newest first, the orders without that document last; the requisition id breaks ties, so paging is stable.
const ORDER_BY: Record<ProcurementOrderSort, Prisma.Sql> = {
  requisition: Prisma.sql`ir."id" DESC`,
  purchaseOrder: Prisma.sql`po."purchaseOrderDate" DESC NULLS LAST, ir."id" DESC`,
  receipt: Prisma.sql`(
    SELECT MAX(d."receivedDate") FROM "GoodsReceivedNoteDelivery" AS d
    WHERE d."goodsReceivedNoteId" = grn."id" AND NOT d."isDeleted"
  ) DESC NULLS LAST, ir."id" DESC`,
}

const FROM = Prisma.sql`
  FROM "InternalRequisition" AS ir
  LEFT JOIN "PurchaseOrder" AS po ON po."internalRequisitionId" = ir."id" AND NOT po."isDeleted"
  LEFT JOIN "GoodsReceivedNote" AS grn ON grn."internalRequisitionId" = ir."id" AND NOT grn."isDeleted"`

/** The ids of one page of orders (requisition ids), in display order. */
export async function findProcurementOrderIds(filter: ProcurementOrderFilter, page: { skip: number; take: number }) {
  const rows = await db.$queryRaw<{ id: number }[]>`
    SELECT ir."id" ${FROM}
    ${where(filter)}
    ORDER BY ${ORDER_BY[filter.sort]}
    LIMIT ${page.take} OFFSET ${page.skip}`
  return rows.map((row) => row.id)
}

export async function countProcurementOrders(filter: ProcurementOrderFilter) {
  const [row] = await db.$queryRaw<{ total: number }[]>`SELECT COUNT(*)::int AS total ${FROM} ${where(filter)}`
  return row?.total ?? 0
}

function where({ search, show, branchId, timezone }: ProcurementOrderFilter) {
  const conditions = [Prisma.sql`NOT ir."isDeleted"`]
  if (branchId !== undefined) conditions.push(Prisma.sql`ir."branchId" = ${branchId}`)
  if (show === "ordered") conditions.push(Prisma.sql`po."id" IS NOT NULL`)
  if (show === "received") conditions.push(Prisma.sql`grn."id" IS NOT NULL`)
  if (search) conditions.push(Prisma.sql`ir."id" IN (${matchingOrderIds(search, timezone)})`)
  return Prisma.sql`WHERE ${Prisma.join(conditions, " AND ")}`
}

// The ids of the requisitions any of whose documents match: one small SELECT per column, joined with UNION, so each
// can use its own index (see modules/sales/sales-overview/sales-overview.service.query.ts).
function matchingOrderIds({ text, days, amount }: OrderSearch, timezone: string) {
  const pattern = containsPattern(text)
  const selects = [
    Prisma.sql`SELECT "id" FROM "InternalRequisition" WHERE "internalRequisitionNumber" ILIKE ${pattern}`,
    Prisma.sql`SELECT "internalRequisitionId" FROM "PurchaseOrder" WHERE "purchaseOrderNumber" ILIKE ${pattern}`,
    Prisma.sql`SELECT "internalRequisitionId" FROM "GoodsReceivedNote" WHERE "grnNumber" ILIKE ${pattern}`,
    Prisma.sql`
      SELECT g."internalRequisitionId" FROM "GoodsReceivedNoteDelivery" AS d JOIN "GoodsReceivedNote" AS g ON g."id" = d."goodsReceivedNoteId"
      WHERE d."supplierInvoiceNumber" ILIKE ${pattern}`,
    // The requisition's supplier, and the purchase order's, which can differ.
    Prisma.sql`
      SELECT r."id" FROM "InternalRequisition" AS r JOIN "Supplier" AS s ON s."id" = r."supplierId"
      WHERE s."name" ILIKE ${pattern} OR s."code" ILIKE ${pattern}`,
    Prisma.sql`
      SELECT p."internalRequisitionId" FROM "PurchaseOrder" AS p JOIN "Supplier" AS s ON s."id" = p."supplierId"
      WHERE s."name" ILIKE ${pattern} OR s."code" ILIKE ${pattern}`,
  ]
  if (days) {
    // The requisition's date is its createdAt, a timestamp: compared from the first day's midnight to the midnight after
    // the last day, in the company's timezone. The purchase order and delivery dates are calendar days.
    const start = Prisma.sql`(${days.first}::date::timestamp AT TIME ZONE ${timezone})`
    const end = Prisma.sql`((${days.last}::date + 1)::timestamp AT TIME ZONE ${timezone})`
    selects.push(
      Prisma.sql`SELECT "id" FROM "InternalRequisition" WHERE "createdAt" >= ${start} AND "createdAt" < ${end}`,
      Prisma.sql`SELECT "internalRequisitionId" FROM "PurchaseOrder" WHERE "purchaseOrderDate" BETWEEN ${days.first}::date AND ${days.last}::date`,
      Prisma.sql`
        SELECT g."internalRequisitionId" FROM "GoodsReceivedNoteDelivery" AS d JOIN "GoodsReceivedNote" AS g ON g."id" = d."goodsReceivedNoteId"
        WHERE d."receivedDate" BETWEEN ${days.first}::date AND ${days.last}::date`,
    )
  }
  if (amount !== null) {
    selects.push(Prisma.sql`SELECT "internalRequisitionId" FROM "PurchaseOrder" WHERE "grandTotal" = ${amount}`)
  }
  return Prisma.join(selects, " UNION ")
}
