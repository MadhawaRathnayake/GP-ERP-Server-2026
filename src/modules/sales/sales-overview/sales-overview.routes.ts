import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { listSalesOrdersQuery, salesOrder, salesOrderIdParams, salesOrderPage } from "./sales-overview.schema.js"
import { getSalesOrder, listSalesOrders } from "./sales-overview.service.js"

// The sales overview: read-only. Orders are made with their first document (quotations, direct invoices).
const routes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    "/",
    {
      schema: {
        querystring: listSalesOrdersQuery,
        response: { 200: salesOrderPage },
        description: "One page of sales orders with their current documents, amount and stage; searched, sorted and filtered here",
      },
      config: {
        permission: "SALES_OVERVIEW.VIEW",
        cache: ["SalesOrder", "Quotation", "Invoice", "DeliveryNote", "Customer", "User", "Setting"],
      },
    },
    (req) => listSalesOrders(req.query),
  )

  app.get(
    "/:id",
    {
      schema: { params: salesOrderIdParams, response: { 200: salesOrder } },
      config: {
        permission: "SALES_OVERVIEW.VIEW",
        cache: ["SalesOrder", "Quotation", "QuotationItem", "Invoice", "InvoiceItem", "DeliveryNote", "Customer", "User", "Product"],
      },
    },
    (req) => getSalesOrder(req.params.id),
  )
}

// The URL the frontend calls, kept from before this module was renamed (app.ts mounts it here).
export const urlPrefix = "/sales-orders"

export default routes
