import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { z } from "zod"
import { createEventStreamGroup, openEventStream, type EventStream } from "#http/event-stream.js"
import { isStillAuthorized } from "#security/auth.plugin.js"
import { getCurrentUser } from "#security/current-user.js"
import type { PermissionKey } from "#security/permissions.js"
import { watchInvoiceChanges } from "#modules/sales/invoices/invoices.events.js"
import { watchDeliveryNoteChanges } from "#modules/sales/delivery-notes/delivery-notes.events.js"
import { watchInternalRequisitionChanges } from "#modules/procurement/internal-requisitions/internal-requisitions.events.js"
import { watchPurchaseOrderChanges } from "#modules/procurement/purchase-orders/purchase-orders.events.js"
import { watchStockTransferChanges } from "#modules/warehouse/stock-transfers/stock-transfers.events.js"
import { watchRepairReceivedNoteChanges } from "#modules/after-sales/repair-received-notes/repair-received-notes.events.js"
import { watchRepairChanges } from "#modules/after-sales/repairs/repairs.events.js"
import { watchRepairInvoiceChanges } from "#modules/after-sales/repair-invoices/repair-invoices.events.js"
import { watchTroubleshootChanges } from "#modules/after-sales/troubleshoots/troubleshoots.events.js"
import { watchWarrantyInvoiceChanges } from "#modules/after-sales/warranty-invoices/warranty-invoices.events.js"
import { watchGoodsReceivedNoteChanges } from "#modules/procurement/goods-received-notes/goods-received-notes.events.js"
import { watchCustomerChanges } from "#modules/master-data/customers/customers.events.js"
import { watchSupplierChanges } from "#modules/master-data/suppliers/suppliers.events.js"
import { watchProductChanges } from "#modules/master-data/products/products.events.js"
import { watchQuotationChanges } from "#modules/sales/quotations/quotations.events.js"
import { watchStockChanges } from "#modules/warehouse/stock/stock.events.js"
import { stockLevel } from "#modules/warehouse/stock/stock.schema.js"

// The app's one live stream: everything kept live in the browser comes through it, so a tab holds one connection
// (browsers allow about six per site over HTTP/1.1). Each event goes only to users with the permission to read what it
// is about; their permissions are reloaded every heartbeat, so a role change applies within 25 s.
const routes: FastifyPluginAsyncZod = async (app) => {
  // Every browser tab connected to this server, and what its user may see.
  const streams = createEventStreamGroup()
  const permissions = new WeakMap<EventStream, ReadonlySet<PermissionKey>>()
  const send = (event: string, data: unknown, permission: PermissionKey) =>
    streams.broadcast(event, data, (stream) => permissions.get(stream)?.has(permission) ?? false)

  const stopStock = await watchStockChanges({
    onChange: (level) => send("stock", z.encode(stockLevel, level), "PRODUCTS.VIEW"),
    // Sent after the database connection comes back, when every watcher may have missed changes, not only stock's.
    onMissed: () => streams.broadcast("resync", {}),
  })
  const stopInvoices = await watchInvoiceChanges((id) => send("invoice", { id }, "INVOICES.VIEW"))
  const stopQuotations = await watchQuotationChanges((id) => send("quotation", { id }, "QUOTATIONS.VIEW"))
  const stopDeliveryNotes = await watchDeliveryNoteChanges((id) => send("deliveryNote", { id }, "DELIVERY_NOTES.VIEW"))
  const stopInternalRequisitions = await watchInternalRequisitionChanges((id) => send("internalRequisition", { id }, "INTERNAL_REQUISITIONS.VIEW"))
  const stopPurchaseOrders = await watchPurchaseOrderChanges((id) => send("purchaseOrder", { id }, "PURCHASE_ORDERS.VIEW"))
  const stopGoodsReceivedNotes = await watchGoodsReceivedNoteChanges((id) => send("goodsReceivedNote", { id }, "GOODS_RECEIVED_NOTES.VIEW"))
  const stopStockTransfers = await watchStockTransferChanges((id) => send("stockTransfer", { id }, "STOCK_TRANSFERS.VIEW"))
  const stopRepairReceivedNotes = await watchRepairReceivedNoteChanges((id) => send("repairReceivedNote", { id }, "REPAIR_RECEIVED_NOTES.VIEW"))
  const stopRepairs = await watchRepairChanges((id) => send("repair", { id }, "REPAIRS.VIEW"))
  const stopRepairInvoices = await watchRepairInvoiceChanges((id) => send("repairInvoice", { id }, "REPAIR_INVOICES.VIEW"))
  const stopTroubleshoots = await watchTroubleshootChanges((id) => send("troubleshoot", { id }, "TROUBLESHOOTS.VIEW"))
  const stopWarrantyInvoices = await watchWarrantyInvoiceChanges((id) => send("warrantyInvoice", { id }, "WARRANTY_INVOICES.VIEW"))
  const stopCustomers = await watchCustomerChanges((id) => send("customer", { id }, "CUSTOMERS.VIEW"))
  const stopSuppliers = await watchSupplierChanges((id) => send("supplier", { id }, "SUPPLIERS.VIEW"))
  const stopProducts = await watchProductChanges((id) => send("product", { id }, "PRODUCTS.VIEW"))
  // Before the server waits for open requests to finish, which a stream never does on its own.
  app.addHook("preClose", async () => streams.closeAll())
  app.addHook("onClose", async () => {
    stopStock()
    stopInvoices()
    stopQuotations()
    stopProducts()
    stopSuppliers()
    stopCustomers()
    stopGoodsReceivedNotes()
    stopStockTransfers()
    stopRepairReceivedNotes()
    stopRepairs()
    stopRepairInvoices()
    stopTroubleshoots()
    stopWarrantyInvoices()
    stopPurchaseOrders()
    stopInternalRequisitions()
    stopDeliveryNotes()
  })

  app.get(
    "/",
    {
      schema: {
        description: [
          "Server-sent events (`text/event-stream`, read with `EventSource`) for any signed-in user. Stays open; the server re-checks the session every heartbeat. Each event reaches only users with the permission named.",
          "- `stock` (PRODUCTS.VIEW): a product's new stock, same shape as an item of `GET /api/v1/stock`. Keep the value with the higher `stockVersion`.",
          "- `invoice` (INVOICES.VIEW): `{ id }` of an invoice that was created or changed; reload it with `GET /api/v1/invoices/by-ids`.",
          "- `quotation` (QUOTATIONS.VIEW): `{ id }` of a quotation that was created, changed or deleted; reload it with `GET /api/v1/quotations/by-ids`.",
          "- `deliveryNote` (DELIVERY_NOTES.VIEW): `{ id }` of a delivery note that was created or changed; reload it with `GET /api/v1/delivery-notes/by-ids`.",
          "- `internalRequisition` (INTERNAL_REQUISITIONS.VIEW): `{ id }` of a internal requisition that was created or changed; reload it with `GET /api/v1/internal-requisitions/by-ids`.",
          "- `purchaseOrder` (PURCHASE_ORDERS.VIEW): `{ id }` of a purchase order that was created or changed; reload it with `GET /api/v1/purchase-orders/by-ids`.",
          "- `goodsReceivedNote` (GOODS_RECEIVED_NOTES.VIEW): `{ id }` of a GRN that was created or changed; reload it with `GET /api/v1/goods-received-notes/by-ids`.",
          "- `stockTransfer` (STOCK_TRANSFERS.VIEW): `{ id }` of a stock transfer that was created or changed (or got a shipment or receipt); reload it with `GET /api/v1/stock-transfers/by-ids`.",
          "- `repairReceivedNote` (REPAIR_RECEIVED_NOTES.VIEW): `{ id }` of a repair received note that was created or changed; reload it with `GET /api/v1/repair-received-notes/by-ids`.",
          "- `repair` (REPAIRS.VIEW): `{ id }` of a repair that was created or changed (or had a unit scanned); reload it with `GET /api/v1/repairs/by-ids`.",
          "- `repairInvoice` (REPAIR_INVOICES.VIEW): `{ id }` of a repair invoice that was created or changed; reload it with `GET /api/v1/repair-invoices/by-ids`.",
          "- `troubleshoot` (TROUBLESHOOTS.VIEW): `{ id }` of a troubleshoot that was created or changed; reload it with `GET /api/v1/troubleshoots/by-ids`.",
          "- `warrantyInvoice` (WARRANTY_INVOICES.VIEW): `{ id }` of a warranty invoice that was created or changed; reload it with `GET /api/v1/warranty-invoices/by-ids`.",
          "- `customer` (CUSTOMERS.VIEW): `{ id }` of a customer that was created, changed or deleted; reload it with `GET /api/v1/customers/by-ids`.",
          "- `supplier` (SUPPLIERS.VIEW): `{ id }` of a supplier that was created, changed or deleted; reload it with `GET /api/v1/suppliers/by-ids`.",
          "- `product` (PRODUCTS.VIEW): `{ id }` of a product that was created, changed or deleted (not stock alone: see `stock`); reload it with `GET /api/v1/products/by-ids`.",
          "- `resync`: changes may have been missed; reload what you keep live (`GET /api/v1/stock`, the newest invoices and quotations).",
        ].join("\n"),
      },
    },
    async (req, reply) => {
      const stream = openEventStream(req, reply, {
        isAllowed: async () => {
          if (!(await isStillAuthorized(req))) return false
          const user = await getCurrentUser(req.user.id)
          if (!user) return false
          permissions.set(stream, new Set(user.permissions))
          return true
        },
      })
      permissions.set(stream, new Set(req.user.permissions))
      streams.add(stream)
      return reply
    },
  )
}

export default routes
