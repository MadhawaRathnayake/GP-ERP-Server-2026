import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { itemReportExcel } from "./item-report.excel.js"
import { itemReport, itemReportQuery } from "./item-report.schema.js"
import { itemReport as runItemReport } from "./item-report.service.js"

const routes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    "/",
    {
      schema: {
        querystring: itemReportQuery,
        response: { 200: itemReport },
        description: "Lines of the invoices finalized in the period: a few columns per line and the totals (the screen and its PDF)",
      },
      config: { permission: "ITEM_REPORT.VIEW" },
    },
    (req) => runItemReport(req.query),
  )

  app.get(
    "/excel",
    {
      schema: {
        querystring: itemReportQuery,
        description: "The same lines as an .xlsx file with every column, cost included",
      },
      config: { permission: "ITEM_REPORT.VIEW" },
    },
    async (req, reply) => {
      const file = await itemReportExcel(req.query)
      return reply
        .header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
        .header("Content-Disposition", `attachment; filename="item-report-${req.query.from}-${req.query.to}.xlsx"`)
        .send(file)
    },
  )
}

export default routes
