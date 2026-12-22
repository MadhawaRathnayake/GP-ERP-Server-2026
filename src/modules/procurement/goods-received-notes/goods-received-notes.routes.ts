import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { readRequestKey } from "#http/requestKey.js"
import { actorOf } from "#security/auth.plugin.js"
import {
  addSerialsBody,
  deliveryBody,
  deliveryNoParams,
  goodsReceivedNote,
  goodsReceivedNoteIdParams,
  goodsReceivedNoteIdsQuery,
  goodsReceivedNotePage,
  goodsReceivedNoteSummaryList,
  listGoodsReceivedNotesQuery,
  orderParams,
  orderReceipt,
  reasonBody,
} from "./goods-received-notes.schema.js"
import {
  addDelivery,
  addSerials,
  cancelGoodsReceivedNote,
  completeGoodsReceivedNote,
  completeIncompleteGoodsReceivedNote,
  getGoodsReceivedNote,
  getOrderReceipt,
  listGoodsReceivedNotes,
  listGoodsReceivedNotesByIds,
  markPartiallyCompleted,
} from "./goods-received-notes.service.js"
import { editDelivery } from "./goods-received-notes.service.edit.js"

const detailTables = [
  "GoodsReceivedNote",
  "GoodsReceivedNoteItem",
  "GoodsReceivedNoteDelivery",
  "GoodsReceivedNoteDeliveryItem",
  "SerialItem",
  "InternalRequisition",
  "PurchaseOrder",
  "Supplier",
  "Product",
  "User",
]

// No approval (docs/decisions/document-lifecycles.md, decision 7). A GRN is created as a draft by its PO's or international
// IR's own action (POST /purchase-orders/:id/goods-received-note, POST /internal-requisitions/:id/goods-received-note).
const routes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    "/",
    {
      schema: { querystring: listGoodsReceivedNotesQuery, response: { 200: goodsReceivedNotePage } },
      config: {
        permission: "GOODS_RECEIVED_NOTES.VIEW",
        cache: ["GoodsReceivedNote", "GoodsReceivedNoteDelivery", "InternalRequisition", "PurchaseOrder", "Supplier", "User"],
      },
    },
    (req) => listGoodsReceivedNotes(req.query),
  )

  // The rows a live `goodsReceivedNote` event names (GET /api/v1/events), so a client keeping the whole list reloads only those.
  // Not cached: the event can arrive before the GoodsReceivedNote cache is cleared, and a cached copy would bring the old row back.
  app.get(
    "/by-ids",
    {
      schema: { querystring: goodsReceivedNoteIdsQuery, response: { 200: goodsReceivedNoteSummaryList } },
      config: { permission: "GOODS_RECEIVED_NOTES.VIEW" },
    },
    (req) => listGoodsReceivedNotesByIds(req.query.ids),
  )

  app.get(
    "/orders/:internalRequisitionId",
    {
      schema: {
        description: "What an order (an IR, with its PO when local) has received so far, its GRN, and whether its GRN can be created",
        params: orderParams,
        response: { 200: orderReceipt },
      },
      config: {
        permission: "GOODS_RECEIVED_NOTES.VIEW",
        cache: [
          "GoodsReceivedNote",
          "GoodsReceivedNoteItem",
          "InternalRequisition",
          "InternalRequisitionItem",
          "PurchaseOrder",
          "PurchaseOrderItem",
          "Supplier",
          "Product",
        ],
      },
    },
    (req) => getOrderReceipt(req.params.internalRequisitionId),
  )

  app.get(
    "/:id",
    {
      schema: { params: goodsReceivedNoteIdParams, response: { 200: goodsReceivedNote } },
      config: { permission: "GOODS_RECEIVED_NOTES.VIEW", cache: detailTables },
    },
    (req) => getGoodsReceivedNote(req.params.id),
  )

  app.post(
    "/:id/deliveries",
    {
      schema: {
        description:
          "Draft or partially completed: enters a delivery; nothing goes into stock until the GRN is marked partially " +
          "completed or completed. Any quantity; a line over its ordered quantity needs `excessReason` (409 GOODS_RECEIVED_NOTE_QUANTITY)",
        params: goodsReceivedNoteIdParams,
        body: deliveryBody,
        response: { 200: goodsReceivedNote },
      },
      config: { permission: "GOODS_RECEIVED_NOTES.EDIT" },
    },
    (req) => addDelivery(req.params.id, req.body, actorOf(req), readRequestKey(req.headers)),
  )

  app.put(
    "/:id/deliveries/:deliveryNo",
    {
      schema: {
        description:
          "Draft or partially completed: replaces a delivery's warehouse, date, supplier invoice, remarks and lines. One " +
          "already in stock moves the difference, refused (409 GOODS_RECEIVED_NOTE_STOCK) when what comes out is no longer " +
          "free in that warehouse, is committed, or its serial units were sold. No approval",
        params: deliveryNoParams,
        body: deliveryBody,
        response: { 200: goodsReceivedNote },
      },
      config: { permission: "GOODS_RECEIVED_NOTES.EDIT" },
    },
    (req) => editDelivery(req.params.id, req.params.deliveryNo, req.body, actorOf(req)),
  )

  app.post(
    "/:id/mark-partially-completed",
    {
      schema: {
        description: "Puts every delivery entered since the last time into stock (→ partiallyCompleted); the GRN stays editable",
        params: goodsReceivedNoteIdParams,
        response: { 200: goodsReceivedNote },
      },
      config: { permission: "GOODS_RECEIVED_NOTES.COMPLETE" },
    },
    (req) => markPartiallyCompleted(req.params.id, actorOf(req)),
  )

  app.post(
    "/:id/complete",
    {
      schema: {
        description: "Final (→ completed): every line arrived in full. Puts what is still only entered into stock",
        params: goodsReceivedNoteIdParams,
        response: { 200: goodsReceivedNote },
      },
      config: { permission: "GOODS_RECEIVED_NOTES.COMPLETE" },
    },
    (req) => completeGoodsReceivedNote(req.params.id, actorOf(req)),
  )

  app.post(
    "/:id/complete-incomplete",
    {
      schema: {
        description: "Final with goods still short (→ completedIncomplete), with the reason. Puts what is still only entered into stock",
        params: goodsReceivedNoteIdParams,
        body: reasonBody,
        response: { 200: goodsReceivedNote },
      },
      config: { permission: "GOODS_RECEIVED_NOTES.COMPLETE" },
    },
    (req) => completeIncompleteGoodsReceivedNote(req.params.id, req.body.reason, actorOf(req)),
  )

  app.post(
    "/:id/cancel",
    {
      schema: {
        description: "Draft only (409 GOODS_RECEIVED_NOTE_STATUS once goods are in stock). Its PO or IR stays GRN created",
        params: goodsReceivedNoteIdParams,
        body: reasonBody,
        response: { 200: goodsReceivedNote },
      },
      config: { permission: "GOODS_RECEIVED_NOTES.CANCEL" },
    },
    (req) => cancelGoodsReceivedNote(req.params.id, req.body.reason, actorOf(req)),
  )

  app.post(
    "/:id/serials",
    {
      schema: {
        description: "Adds serials for units of a serial-tracked line already in stock, last seen in `warehouseId`; moves no stock. Any status but cancelled. 409 NO_STOCK_WITHOUT_SERIAL when that much of the product's stock no longer lacks a serial",
        params: goodsReceivedNoteIdParams,
        body: addSerialsBody,
        response: { 200: goodsReceivedNote },
      },
      config: { permission: "GOODS_RECEIVED_NOTES.ADD_SERIALS" },
    },
    (req) => addSerials(req.params.id, req.body, actorOf(req)),
  )
}

export default routes
