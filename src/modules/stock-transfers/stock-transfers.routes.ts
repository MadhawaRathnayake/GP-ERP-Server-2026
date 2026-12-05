import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { actorOf } from "#security/auth.plugin.js"
import { rejectBody } from "#modules/approvals/approvals.schema.js"
import {
  cancelStockTransferBody,
  createReceiptBody,
  createShipmentBody,
  createStockTransferBody,
  listStockTransfersQuery,
  stockTransfer,
  stockTransferIdParams,
  stockTransferIdsQuery,
  stockTransferPage,
  stockTransferSummaryList,
  updateStockTransferBody,
} from "./stock-transfers.schema.js"
import {
  approveStockTransfer,
  cancelStockTransfer,
  createStockTransfer,
  getStockTransfer,
  listStockTransfers,
  listStockTransfersByIds,
  receiveGoods,
  rejectStockTransfer,
  sendShipment,
  updateStockTransfer,
} from "./stock-transfers.service.js"

// Each action has its own route and permission (docs/plans/warehouses.md §5.4).
const routes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    "/",
    {
      schema: { querystring: listStockTransfersQuery, response: { 200: stockTransferPage } },
      config: { permission: "STOCK_TRANSFERS.VIEW", cache: ["StockTransfer", "User"] },
    },
    (req) => listStockTransfers(req.query),
  )

  // The rows a live `stockTransfer` event names (GET /api/v1/events). Not cached: the event can arrive before the
  // StockTransfer cache is cleared, and a cached copy would bring the old row back.
  app.get(
    "/by-ids",
    {
      schema: { querystring: stockTransferIdsQuery, response: { 200: stockTransferSummaryList } },
      config: { permission: "STOCK_TRANSFERS.VIEW" },
    },
    (req) => listStockTransfersByIds(req.query.ids),
  )

  app.get(
    "/:id",
    {
      schema: { params: stockTransferIdParams, response: { 200: stockTransfer } },
      config: {
        permission: "STOCK_TRANSFERS.VIEW",
        cache: [
          "StockTransfer",
          "StockTransferItem",
          "StockTransferShipment",
          "StockTransferShipmentItem",
          "StockTransferReceipt",
          "StockTransferReceiptItem",
          "StockTransferSerialItem",
          "SerialItem",
          "Invoice",
          "Product",
          "User",
          "Approval",
        ],
      },
    },
    (req) => getStockTransfer(req.params.id),
  )

  app.post(
    "/",
    {
      schema: {
        body: createStockTransferBody,
        response: { 201: stockTransfer },
        description:
          "Reserves every line in `fromWarehouseId` at once: 409 `NOT_ENOUGH_STOCK` unless available stock and the " +
          "warehouse's free stock (on hand − reserved) cover it. A line with `invoiceId` moves that finalized invoice's " +
          "committed stock instead (409 `STOCK_TRANSFER_INVOICE` / `STOCK_TRANSFER_QUANTITY` when it can't). Saved as " +
          "pending, or approved when stock transfers don't need approval (Admin → Approvals).",
      },
      config: { permission: "STOCK_TRANSFERS.CREATE" },
    },
    async (req, reply) => reply.status(201).send(await createStockTransfer(req.body, actorOf(req))),
  )

  app.patch(
    "/:id",
    {
      schema: {
        params: stockTransferIdParams,
        body: updateStockTransferBody,
        response: { 200: stockTransfer },
        description:
          "Pending and rejected only (409 `STOCK_TRANSFER_NOT_EDITABLE`). `items` replaces every line; the reservation " +
          "follows. Sets the status again as on create, so editing a rejected transfer submits it again.",
      },
      config: { permission: "STOCK_TRANSFERS.EDIT" },
    },
    (req) => updateStockTransfer(req.params.id, req.body, actorOf(req)),
  )

  app.post(
    "/:id/approve",
    {
      schema: { params: stockTransferIdParams, response: { 200: stockTransfer }, description: "Pending only (409 `STOCK_TRANSFER_NOT_PENDING`)." },
      config: { permission: "STOCK_TRANSFERS.APPROVE" },
    },
    (req) => approveStockTransfer(req.params.id, actorOf(req)),
  )

  app.post(
    "/:id/reject",
    {
      schema: {
        params: stockTransferIdParams,
        body: rejectBody,
        response: { 200: stockTransfer },
        description: "Pending only (409 `STOCK_TRANSFER_NOT_PENDING`). Gives the reservation back; it can then be edited and resubmitted.",
      },
      config: { permission: "STOCK_TRANSFERS.REJECT" },
    },
    (req) => rejectStockTransfer(req.params.id, req.body.reason, actorOf(req)),
  )

  app.post(
    "/:id/cancel",
    {
      schema: {
        params: stockTransferIdParams,
        body: cancelStockTransferBody,
        response: { 200: stockTransfer },
        description:
          "Only before anything is sent (pending, approved or rejected; 409 `STOCK_TRANSFER_NOT_CANCELLABLE`). Gives the reservation back.",
      },
      config: { permission: "STOCK_TRANSFERS.DELETE" },
    },
    (req) => cancelStockTransfer(req.params.id, req.body.reason, actorOf(req)),
  )

  app.post(
    "/:id/shipments",
    {
      schema: {
        params: stockTransferIdParams,
        body: createShipmentBody,
        response: { 201: stockTransfer },
        description:
          "Approved or in transit only (409 `STOCK_TRANSFER_STATUS`). Per line, at most what is left to send (409 " +
          "`STOCK_TRANSFER_QUANTITY`); serial products list a serial per unit, in stock in the source and not on a draft " +
          "invoice, or the line's invoice's units (409 `STOCK_TRANSFER_SERIALS`, `SERIAL_ITEMS_NOT_AVAILABLE`, `SERIAL_ITEMS_PICKED`).",
      },
      config: { permission: "STOCK_TRANSFERS.SEND" },
    },
    async (req, reply) => reply.status(201).send(await sendShipment(req.params.id, req.body, actorOf(req))),
  )

  app.post(
    "/:id/receipts",
    {
      schema: {
        params: stockTransferIdParams,
        body: createReceiptBody,
        response: { 201: stockTransfer },
        description:
          "In transit only (409 `STOCK_TRANSFER_STATUS`). Per line, at most what is in transit (409 `STOCK_TRANSFER_QUANTITY`); " +
          "serial products list a serial per unit, only this line's units in transit (409 `STOCK_TRANSFER_SERIALS`). " +
          "Completed once everything has been received.",
      },
      config: { permission: "STOCK_TRANSFERS.RECEIVE" },
    },
    async (req, reply) => reply.status(201).send(await receiveGoods(req.params.id, req.body, actorOf(req))),
  )
}

export default routes
