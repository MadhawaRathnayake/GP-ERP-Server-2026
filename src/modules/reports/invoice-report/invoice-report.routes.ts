import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { invoiceReportExcel } from "./invoice-report.excel.js"
import { invoiceReport, invoiceReportQuery } from "./invoice-report.schema.js"
import { invoiceReport as runInvoiceReport } from "./invoice-report.service.js"

// The invoice report: read live from the database on every request, never cached.
const routes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    "/",
    {
      schema: {
        querystring: invoiceReportQuery,
        response: { 200: invoiceReport },
        description: "Sales invoices finalized in the period: a few columns per invoice and the totals (the screen and its PDF)",
      },
      config: { permission: "INVOICE_REPORT.VIEW" },
    },
    (req) => runInvoiceReport(req.query),
  )

  app.get(
    "/excel",
    {
      schema: {
        querystring: invoiceReportQuery,
        description: "The same invoices as an .xlsx file with every detail and their lines",
      },
      config: { permission: "INVOICE_REPORT.VIEW" },
    },
    async (req, reply) => {
      const file = await invoiceReportExcel(req.query)
      return reply
        .header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
        .header("Content-Disposition", `attachment; filename="invoice-report-${req.query.from}-${req.query.to}.xlsx"`)
        .send(file)
    },
  )
}

export default routes
