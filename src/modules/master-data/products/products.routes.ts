import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { syncQuery } from "#http/pagination.js"
import { actorOf } from "#security/auth.plugin.js"
import { productAccessoryList, setProductAccessoriesBody } from "#modules/master-data/accessories/accessories.schema.js"
import { listProductAccessories, setProductAccessories } from "#modules/master-data/accessories/accessories.service.js"
import { rejectBody } from "#modules/admin/approvals/approvals.schema.js"
import { createImageUploadUrl } from "./products.images.js"
import {
  createProductBody,
  imageUpload,
  imageUploadBody,
  listProductsQuery,
  listStockAdjustmentsQuery,
  product,
  productIdParams, productIdsQuery, productList,
  productPage,
  productSync,
  stockAdjustmentBody,
  stockAdjustmentIdParams,
  stockAdjustmentPage,
  stockAdjustmentResult,
  updateProductBody,
} from "./products.schema.js"
import {
  adjustStock,
  approveStockAdjustment,
  cancelStockAdjustment,
  getStockAdjustmentFor,
  listStockAdjustments,
  rejectStockAdjustment,
  SEE_ADJUSTMENTS_PERMISSIONS,
} from "./products.service.adjustments.js"
import { createProduct, deleteProduct, getProduct, listProducts, listProductsByIds, syncProducts, updateProduct } from "./products.service.js"

const routes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    "/",
    {
      schema: { querystring: listProductsQuery, response: { 200: productPage } },
      config: { permission: "PRODUCTS.VIEW", cache: ["Product", "StockLevel"] },
    },
    (req) => listProducts(req.query),
  )

  // The list every client keeps, then only what changed (pagination.ts → Sync). Not cached: every `since` is a new URL,
  // and the query is small.
  app.get(
    "/sync",
    {
      schema: { querystring: syncQuery, response: { 200: productSync } },
      config: { permission: "PRODUCTS.VIEW" },
    },
    (req) => syncProducts(req.query),
  )

  // The rows a live `product` event names (GET /api/v1/events), deleted ones included, so a client keeping the whole
  // list reloads only those. Not cached: the event can arrive before the Product cache is cleared, and a cached copy
  // would bring the old row back.
  app.get(
    "/by-ids",
    {
      schema: { querystring: productIdsQuery, response: { 200: productList } },
      config: { permission: "PRODUCTS.VIEW" },
    },
    (req) => listProductsByIds(req.query.ids),
  )

  app.get(
    "/:id",
    {
      schema: { params: productIdParams, response: { 200: product } },
      config: { permission: "PRODUCTS.VIEW", cache: ["Product", "StockLevel"] },
    },
    (req) => getProduct(req.params.id),
  )

  app.post(
    "/",
    {
      schema: { body: createProductBody, response: { 201: product } },
      config: { permission: "PRODUCTS.CREATE" },
    },
    async (req, reply) => reply.status(201).send(await createProduct(req.body, actorOf(req))),
  )

  // Step 1 of saving an image: the browser PUTs the file to uploadUrl, then sends publicUrl as imageUrl.
  app.post(
    "/image-upload-url",
    {
      schema: { body: imageUploadBody, response: { 200: imageUpload } },
      config: { permission: "PRODUCTS.EDIT" },
    },
    (req) => createImageUploadUrl(req.body.contentType),
  )

  app.patch(
    "/:id",
    {
      schema: { params: productIdParams, body: updateProductBody, response: { 200: product } },
      config: { permission: "PRODUCTS.EDIT" },
    },
    (req) => updateProduct(req.params.id, req.body, actorOf(req)),
  )

  // What comes with a product is part of the product, so it takes the product's codes, not ACCESSORIES.* (an exception
  // to "own permission group"): whoever may edit the product may say what comes in its box. ACCESSORIES.* is for the
  // accessory list itself (modules/master-data/accessories).
  app.get(
    "/:id/accessories",
    {
      schema: { description: "What comes with every unit of the product", params: productIdParams, response: { 200: productAccessoryList } },
      config: { permission: "PRODUCTS.VIEW", cache: ["ProductAccessory", "Accessory", "Product"] },
    },
    (req) => listProductAccessories(req.params.id),
  )

  app.put(
    "/:id/accessories",
    {
      schema: { params: productIdParams, body: setProductAccessoriesBody, response: { 200: productAccessoryList } },
      config: { permission: "PRODUCTS.EDIT" },
    },
    (req) => setProductAccessories(req.params.id, req.body, actorOf(req)),
  )

  app.post(
    "/:id/stock-adjustments",
    {
      schema: {
        description:
          "Changes stock on hand in `warehouseId` by hand, with a reason: `quantity` or `remove` (units in stock) for any product; `add` or `register` units of a serial-tracked one (409 TRACKING_MISMATCH otherwise). When stock adjustments need approval (Admin → Approvals) it is saved as `pending` and stock doesn't change until approved; otherwise it is applied at once (`approved`). 409 NOT_ENOUGH_STOCK when it would take on hand or available stock below zero; 409 SERIALS_NEEDED when a decrease would take stock that has serial numbers (remove those units instead); 409 NO_STOCK_WITHOUT_SERIAL when `register` gives more serials than the stock without one. 409 SERIAL_ITEMS_PICKED when a unit to remove is scanned on a draft invoice.",
        params: productIdParams,
        body: stockAdjustmentBody,
        response: { 200: stockAdjustmentResult },
      },
      config: { permission: "PRODUCTS.ADJUST_STOCK" },
    },
    (req) => adjustStock(req.params.id, req.body, actorOf(req)),
  )

  app.get(
    "/stock-adjustments",
    {
      schema: {
        querystring: listStockAdjustmentsQuery,
        response: { 200: stockAdjustmentPage },
        description: `Newest first. Needs ${SEE_ADJUSTMENTS_PERMISSIONS.join(" or ")}: without STOCK_ADJUSTMENTS.VIEW only the user's own.`,
      },
      config: { cache: { tables: ["StockAdjustment", "Product", "User", "Role", "RolePermission"], perUser: true } },
    },
    (req) => listStockAdjustments(req.query, req.user),
  )

  app.get(
    "/stock-adjustments/:adjustmentId",
    {
      schema: {
        params: stockAdjustmentIdParams,
        response: { 200: stockAdjustmentResult },
        description: `Needs ${SEE_ADJUSTMENTS_PERMISSIONS.join(" or ")}: without STOCK_ADJUSTMENTS.VIEW only the user's own (404 otherwise).`,
      },
      config: { cache: { tables: ["StockAdjustment", "Approval", "Product", "StockLevel", "User", "Role", "RolePermission"], perUser: true } },
    },
    (req) => getStockAdjustmentFor(req.params.adjustmentId, req.user),
  )

  app.post(
    "/stock-adjustments/:adjustmentId/approve",
    {
      schema: {
        description:
          "Applies a pending adjustment, checked again against stock now: the same 409s as making it, and 409 STOCK_ADJUSTMENT_NOT_PENDING.",
        params: stockAdjustmentIdParams,
        response: { 200: stockAdjustmentResult },
      },
      config: { permission: "STOCK_ADJUSTMENTS.APPROVE" },
    },
    (req) => approveStockAdjustment(req.params.adjustmentId, actorOf(req)),
  )

  app.post(
    "/stock-adjustments/:adjustmentId/reject",
    {
      schema: {
        description: "Refuses a pending adjustment, with a reason; stock doesn't change. 409 STOCK_ADJUSTMENT_NOT_PENDING.",
        params: stockAdjustmentIdParams,
        body: rejectBody,
        response: { 200: stockAdjustmentResult },
      },
      config: { permission: "STOCK_ADJUSTMENTS.REJECT" },
    },
    (req) => rejectStockAdjustment(req.params.adjustmentId, req.body.reason, actorOf(req)),
  )

  app.post(
    "/stock-adjustments/:adjustmentId/cancel",
    {
      schema: {
        description:
          "Takes back a pending adjustment; only the one who asked (403 NOT_ADJUSTMENT_REQUESTER). 409 STOCK_ADJUSTMENT_NOT_PENDING.",
        params: stockAdjustmentIdParams,
        response: { 200: stockAdjustmentResult },
      },
      config: { permission: "PRODUCTS.ADJUST_STOCK" },
    },
    (req) => cancelStockAdjustment(req.params.adjustmentId, actorOf(req), req.user),
  )

  app.delete(
    "/:id",
    {
      schema: { params: productIdParams },
      config: { permission: "PRODUCTS.DELETE" },
    },
    async (req, reply) => {
      await deleteProduct(req.params.id, actorOf(req))
      return reply.status(204).send()
    },
  )
}

export default routes
