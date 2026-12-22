import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { readRequestKey } from "#http/requestKey.js"
import { actorOf } from "#security/auth.plugin.js"
import { rejectBody } from "#modules/admin/approvals/approvals.schema.js"
import { goodsReceivedNote } from "#modules/procurement/goods-received-notes/goods-received-notes.schema.js"
import {
  cancelPurchaseOrderBody,
  createPurchaseOrderBody,
  listPurchaseOrdersQuery,
  purchaseOrder,
  purchaseOrderIdParams,
  purchaseOrderIdsQuery,
  purchaseOrderPage,
  purchaseOrderSummaryList,
  updatePurchaseOrderBody,
} from "./purchase-orders.schema.js"
import {
  approvePurchaseOrder,
  cancelPurchaseOrder,
  createGoodsReceivedNoteFromPurchaseOrder,
  createPurchaseOrder,
  getPurchaseOrder,
  listPurchaseOrders,
  listPurchaseOrdersByIds,
  rejectPurchaseOrder,
  updatePurchaseOrder,
} from "./purchase-orders.service.js"

// Each action has its own route and permission (approving and rejecting are separate grants).
const routes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    "/",
    {
      schema: { querystring: listPurchaseOrdersQuery, response: { 200: purchaseOrderPage } },
      config: { permission: "PURCHASE_ORDERS.VIEW", cache: ["PurchaseOrder", "InternalRequisition", "Supplier", "User"] },
    },
    (req) => listPurchaseOrders(req.query),
  )

  // The rows a live `purchaseOrder` event names (GET /api/v1/events), so a client keeping the whole list reloads only those.
  // Not cached: the event can arrive before the PurchaseOrder cache is cleared, and a cached copy would bring the old row back.
  app.get(
    "/by-ids",
    {
      schema: { querystring: purchaseOrderIdsQuery, response: { 200: purchaseOrderSummaryList } },
      config: { permission: "PURCHASE_ORDERS.VIEW" },
    },
    (req) => listPurchaseOrdersByIds(req.query.ids),
  )

  app.get(
    "/:id",
    {
      schema: { params: purchaseOrderIdParams, response: { 200: purchaseOrder } },
      config: {
        permission: "PURCHASE_ORDERS.VIEW",
        cache: ["PurchaseOrder", "PurchaseOrderItem", "InternalRequisition", "Supplier", "Product", "User", "Approval"],
      },
    },
    (req) => getPurchaseOrder(req.params.id),
  )

  app.post(
    "/",
    {
      schema: {
        body: createPurchaseOrderBody,
        response: { 201: purchaseOrder },
        description:
          "From a local internal requisition with no PO (409 `PURCHASE_ORDER_SOURCE` otherwise). A pending IR is " +
          "approved by this save, which also needs `INTERNAL_REQUISITIONS.APPROVE` (403). The IR becomes poCreated. " +
          "Saved as pending, or as approved when purchase orders don't need approval (Admin → Approvals).",
      },
      config: { permission: "PURCHASE_ORDERS.CREATE" },
    },
    async (req, reply) => reply.status(201).send(await createPurchaseOrder(req.body, actorOf(req), req.user.permissions, readRequestKey(req.headers))),
  )

  app.patch(
    "/:id",
    {
      schema: {
        params: purchaseOrderIdParams,
        body: updatePurchaseOrderBody,
        response: { 200: purchaseOrder },
        description:
          "Pending and rejected only (409 `PURCHASE_ORDER_NOT_EDITABLE`). `items` replaces every line. Sets the status " +
          "again as on create, so editing a rejected PO submits it again.",
      },
      config: { permission: "PURCHASE_ORDERS.EDIT" },
    },
    (req) => updatePurchaseOrder(req.params.id, req.body, actorOf(req)),
  )

  app.post(
    "/:id/approve",
    {
      schema: {
        params: purchaseOrderIdParams,
        response: { 200: purchaseOrder },
        description: "Pending only (409 `PURCHASE_ORDER_NOT_PENDING`).",
      },
      config: { permission: "PURCHASE_ORDERS.APPROVE" },
    },
    (req) => approvePurchaseOrder(req.params.id, actorOf(req)),
  )

  app.post(
    "/:id/reject",
    {
      schema: {
        params: purchaseOrderIdParams,
        body: rejectBody,
        response: { 200: purchaseOrder },
        description: "Pending only (409 `PURCHASE_ORDER_NOT_PENDING`). It can then be edited and submitted again.",
      },
      config: { permission: "PURCHASE_ORDERS.REJECT" },
    },
    (req) => rejectPurchaseOrder(req.params.id, req.body.reason, actorOf(req)),
  )

  app.post(
    "/:id/cancel",
    {
      schema: {
        params: purchaseOrderIdParams,
        body: cancelPurchaseOrderBody,
        response: { 200: purchaseOrder },
        description:
          "Pending or rejected → cancelled, approved → cancelledAfterApproved, grnCreated → cancelledAfterFinalized. " +
          "Never touches its IR or GRN: 409 `PURCHASE_ORDER_NOT_CANCELLABLE` while its GRN is alive (cancel it first), " +
          "`PURCHASE_ORDER_CANCELLED` when already cancelled.",
      },
      config: { permission: "PURCHASE_ORDERS.CANCEL" },
    },
    (req) => cancelPurchaseOrder(req.params.id, req.body.reason, actorOf(req)),
  )

  // "Create draft GRN" and "Finalize and create GRN": the same result; the client opens the GRN for the second.
  app.post(
    "/:id/goods-received-note",
    {
      schema: {
        params: purchaseOrderIdParams,
        response: { 201: goodsReceivedNote },
        description:
          "An approved PO whose order has no GRN: makes the draft GRN (nothing in stock) and sets the PO to grnCreated. " +
          "409 `GOODS_RECEIVED_NOTE_SOURCE` when it isn't approved or the order already has a GRN.",
      },
      config: { permission: "GOODS_RECEIVED_NOTES.CREATE" },
    },
    async (req, reply) => reply.status(201).send(await createGoodsReceivedNoteFromPurchaseOrder(req.params.id, actorOf(req), readRequestKey(req.headers))),
  )
}

export default routes
