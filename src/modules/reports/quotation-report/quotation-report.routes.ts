import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { quotationReportExcel } from "./quotation-report.excel.js"
import { quotationReport, quotationReportQuery } from "./quotation-report.schema.js"
import { quotationReport as runQuotationReport } from "./quotation-report.service.js"

const routes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    "/",
    {
      schema: {
        querystring: quotationReportQuery,
        response: { 200: quotationReport },
        description: "Quotations dated in the period, in any status: a few columns per quotation, the totals and the count per status",
      },
      config: { permission: "QUOTATION_REPORT.VIEW" },
    },
    (req) => runQuotationReport(req.query),
  )

  app.get(
    "/excel",
    {
      schema: {
        querystring: quotationReportQuery,
        description: "The same quotations as an .xlsx file with every detail and their lines",
      },
      config: { permission: "QUOTATION_REPORT.VIEW" },
    },
    async (req, reply) => {
      const file = await quotationReportExcel(req.query)
      return reply
        .header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
        .header("Content-Disposition", `attachment; filename="quotation-report-${req.query.from}-${req.query.to}.xlsx"`)
        .send(file)
    },
  )
}

export default routes
