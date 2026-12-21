import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { actorOf } from "#security/auth.plugin.js"
import { createWarehouseBody, listWarehousesQuery, updateWarehouseBody, warehouse, warehouseIdParams, warehouseList } from "./warehouses.schema.js"
import { createWarehouse, deleteWarehouse, getWarehouse, listWarehouses, updateWarehouse } from "./warehouses.service.js"

// Reading warehouses needs only a session, like GET /branches: the screens where goods are handled (GRN, serial scans,
// delivery note, adjustment, transfer) pick one, and stock is shown per warehouse. WAREHOUSES.VIEW shows the
// Admin → Warehouses card.
const routes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    "/",
    {
      schema: { querystring: listWarehousesQuery, response: { 200: warehouseList } },
      config: { cache: ["Warehouse"] },
    },
    (req) => listWarehouses(req.query),
  )

  app.get(
    "/:id",
    {
      schema: { params: warehouseIdParams, response: { 200: warehouse } },
      config: { cache: ["Warehouse"] },
    },
    (req) => getWarehouse(req.params.id),
  )

  app.post(
    "/",
    {
      schema: { body: createWarehouseBody, response: { 201: warehouse } },
      config: { permission: "WAREHOUSES.CREATE" },
    },
    async (req, reply) => reply.status(201).send(await createWarehouse(req.body, actorOf(req))),
  )

  app.patch(
    "/:id",
    {
      schema: { params: warehouseIdParams, body: updateWarehouseBody, response: { 200: warehouse } },
      config: { permission: "WAREHOUSES.EDIT" },
    },
    (req) => updateWarehouse(req.params.id, req.body, actorOf(req)),
  )

  app.delete(
    "/:id",
    {
      schema: { params: warehouseIdParams },
      config: { permission: "WAREHOUSES.DELETE" },
    },
    async (req, reply) => {
      await deleteWarehouse(req.params.id, actorOf(req))
      return reply.status(204).send()
    },
  )
}

export default routes
