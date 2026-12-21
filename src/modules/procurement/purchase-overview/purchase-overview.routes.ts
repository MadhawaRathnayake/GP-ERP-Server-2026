import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { listProcurementOrdersQuery, procurementOrder, procurementOrderIdParams, procurementOrderPage } from "./purchase-overview.schema.js"
import { getProcurementOrder, listProcurementOrders } from "./purchase-overview.service.js"

// The purchase overview: read-only. An order is an internal requisition, with its purchase order and GRN.
const routes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    "/",
    {
      schema: {
        querystring: listProcurementOrdersQuery,
        response: { 200: procurementOrderPage },
        description: "One page of procurement orders with their documents, quantities and stage; searched, sorted and filtered here",
      },
      config: {
        permission: "PURCHASE_OVERVIEW.VIEW",
        cache: [
          "InternalRequisition",
          "InternalRequisitionItem",
          "PurchaseOrder",
          "PurchaseOrderItem",
          "GoodsReceivedNote",
          "GoodsReceivedNoteItem",
          "GoodsReceivedNoteDelivery",
          "Approval",
          "Supplier",
          "User",
          "Setting",
        ],
      },
    },
    (req) => listProcurementOrders(req.query),
  )

  app.get(
    "/:id",
    {
      schema: { params: procurementOrderIdParams, response: { 200: procurementOrder } },
      config: {
        permission: "PURCHASE_OVERVIEW.VIEW",
        cache: [
          "InternalRequisition",
          "InternalRequisitionItem",
          "PurchaseOrder",
          "PurchaseOrderItem",
          "GoodsReceivedNote",
          "GoodsReceivedNoteItem",
          "GoodsReceivedNoteDelivery",
          "Approval",
          "Supplier",
          "User",
          "Product",
        ],
      },
    },
    (req) => getProcurementOrder(req.params.id),
  )
}

// The URL the frontend calls, kept from before this module was renamed (app.ts mounts it here).
export const urlPrefix = "/procurement-orders"

export default routes
