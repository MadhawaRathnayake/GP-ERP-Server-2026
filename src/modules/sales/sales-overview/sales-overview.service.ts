import type { Prisma } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { NotFoundError } from "#http/errors.js"
import { paginate } from "#http/pagination.js"
import { getSettings } from "#modules/admin/settings/settings.service.js"
import { currentInvoice, isCancelledInvoice, liveDeliveryNote, salesStage, salesSteps } from "./sales-overview.rules.lifecycle.js"
import { countSalesOrders, findSalesOrderIds } from "./sales-overview.service.query.js"
import type { ListSalesOrdersQuery } from "./sales-overview.schema.js"
import { parseOrderSearch } from "./sales-overview.rules.search.js"

// The sales overview: every sales order with its documents, read-only. Orders are made by the quotation and invoice
// services; this module only reads them. The zod schemas pick the fields to send from the rows built here.

const party = { select: { id: true, name: true } } as const
const customer = { select: { id: true, code: true, name: true } } as const

const invoiceInclude = {
  customer,
  salesManager: party,
  creator: party,
  finalizer: party,
  canceller: party,
  itemPreparer: party,
  // The latest only: the lifecycle reads it (a cancelled draft note may be followed by a new one).
  deliveryNotes: { orderBy: { id: "desc" }, take: 1, include: { itemVerifier: party, itemIssuer: party, deliveredBy: party } },
} satisfies Prisma.InvoiceInclude

const quotationInclude = { customer, salesManager: party, creator: party, confirmedBy: party } satisfies Prisma.QuotationInclude

// What a list row needs. Every invoice comes along (usually one): the lifecycle needs the cancelled ones too.
const summaryInclude = {
  quotation: { include: quotationInclude },
  invoices: { where: { isDeleted: false }, orderBy: { id: "desc" }, include: invoiceInclude },
} satisfies Prisma.SalesOrderInclude

const lines = { where: { isDeleted: false }, orderBy: { lineNo: "asc" }, include: { product: { select: { sku: true } } } } as const

const detailInclude = {
  quotation: { include: { ...quotationInclude, items: lines } },
  invoices: { ...summaryInclude.invoices, include: { ...invoiceInclude, items: lines } },
} satisfies Prisma.SalesOrderInclude

type SummaryRow = Prisma.SalesOrderGetPayload<{ include: typeof summaryInclude }>
type DetailRow = Prisma.SalesOrderGetPayload<{ include: typeof detailInclude }>

export async function listSalesOrders({ q, sort, show, branch, ...page }: ListSalesOrdersQuery) {
  const { timezone } = await getSettings()
  const filter = { search: parseOrderSearch(q), sort, show, branchId: branch, timezone }
  return paginate(
    page,
    async (args) => {
      const ids = await findSalesOrderIds(filter, args)
      const orders = await db.salesOrder.findMany({ where: { id: { in: ids } }, include: summaryInclude })
      const byId = new Map(orders.map((order) => [order.id, order]))
      // In the page's order, which findMany doesn't keep.
      return ids.flatMap((id) => {
        const order = byId.get(id)
        return order ? [toSummary(order)] : []
      })
    },
    () => countSalesOrders(filter),
  )
}

export async function getSalesOrder(id: number) {
  const order = await db.salesOrder.findUnique({ where: { id }, include: detailInclude })
  if (!order || order.isDeleted || order.quotation?.isDeleted) throw new NotFoundError("Sales order", String(id))
  return toDetail(order)
}

/**
 * The documents an order is made of, and the one that speaks for it now: the live invoice, else the quotation, else
 * (a cancelled direct invoice) the last invoice. Every order has a quotation or an invoice.
 */
function documentsOf<Q extends SummaryRow["quotation"], I extends SummaryRow["invoices"][number]>(order: {
  id: number
  quotation: Q
  invoices: I[]
}) {
  const invoice = currentInvoice(order.invoices)
  const liveInvoice = invoice && !isCancelledInvoice(invoice.status) ? invoice : null
  const leading = liveInvoice ?? order.quotation ?? invoice
  if (!leading) throw new Error(`Sales order ${order.id} has neither a quotation nor an invoice`)
  return { quotation: order.quotation, invoice, liveInvoice, leading, deliveryNote: liveDeliveryNote(invoice) }
}

function toSummary(order: SummaryRow) {
  const { quotation, invoice, liveInvoice, leading, deliveryNote } = documentsOf(order)
  // Quotations are for sales only; an imported old order's invoice may be a service or warranty one.
  const type = invoice?.type ?? "sales"
  const lifecycle = { type, quotation, invoices: order.invoices }
  const stage = salesStage(lifecycle)
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    createdAt: order.createdAt,
    branchId: order.branchId,
    type,
    customer: leading.customer,
    quotation,
    invoice: invoice && { ...invoice, number: invoice.invoiceNumber ?? invoice.draftNumber },
    deliveryNote,
    amount: liveInvoice || !quotation
      ? { value: leading.grandTotal, source: "invoice" as const }
      : { value: quotation.grandTotal, source: "quotation" as const },
    stage,
    steps: salesSteps(lifecycle, stage),
  }
}

function toDetail(order: DetailRow) {
  const { leading, deliveryNote } = documentsOf(order)
  return {
    ...toSummary(order),
    quotation: order.quotation,
    salesManager: leading.salesManager,
    deliveryLocation: leading.deliveryLocation,
    invoices: order.invoices.map((invoice) => ({ ...invoice, number: invoice.invoiceNumber ?? invoice.draftNumber })),
    deliveryNote: deliveryNote && {
      ...deliveryNote,
      itemVerifier: deliveryNote.itemVerifier?.name ?? deliveryNote.oldItemVerifierName,
      itemIssuer: deliveryNote.itemIssuer?.name ?? deliveryNote.oldItemIssuerName,
      deliveredBy: deliveryNote.deliveredBy?.name ?? null,
    },
    lines: leading.items.map((item) => ({ ...item, sku: item.product.sku })),
    linesFrom: leading === order.quotation ? ("quotation" as const) : ("invoice" as const),
    totals: { ...leading, serviceCharge: "serviceCharge" in leading ? leading.serviceCharge : null },
  }
}
