import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { stockLevels, stockProblems } from "./stock.schema.js"
import { checkStock, listStockLevels } from "./stock.service.js"

// Stock is product data, so it needs PRODUCTS.VIEW like GET /products, which returns the same columns. Its changes are
// pushed on the app's live stream (modules/events).
const routes: FastifyPluginAsyncZod = async (app) => {
  // Not cached: a cached copy could be older than changes a client already received on the stream.
  app.get(
    "/",
    {
      schema: {
        description:
          "Current stock of every active product. Load it whenever the event stream (`GET /api/v1/events`) (re)connects or sends `resync`.",
        response: { 200: stockLevels },
      },
      config: { permission: "PRODUCTS.VIEW" },
    },
    () => listStockLevels(),
  )

  app.get(
    "/check",
    {
      schema: {
        description:
          "The products whose stock figures don't add up (docs/plans/warehouses.md §3): available isn't on hand − committed, " +
          "or a warehouse holds more serial units than its on hand. Empty when stock is right.",
        response: { 200: stockProblems },
      },
      config: { permission: "PRODUCTS.VIEW" },
    },
    () => checkStock(),
  )
}

export default routes
