import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { salesSummary, salesSummaryQuery } from "./sales-summary.schema.js"
import { salesSummary as runSalesSummary } from "./sales-summary.service.js"

const routes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    "/",
    {
      schema: {
        querystring: salesSummaryQuery,
        response: { 200: salesSummary },
        description:
          "Net sales (without VAT) of a month and the 5 before it, by month, day, category and top customer. An invoice counts in the month it was finalized; one cancelled later is a minus in the month it was cancelled",
      },
      config: { permission: "SALES_SUMMARY.VIEW" },
    },
    (req) => runSalesSummary(req.query),
  )
}

export default routes
