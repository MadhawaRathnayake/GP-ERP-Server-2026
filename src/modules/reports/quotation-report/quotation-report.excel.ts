// exceljs is loaded on the first export, not at startup: it is slow to import and the server must start fast.
import type ExcelJS from "exceljs"
import type { Prisma } from "#generated/prisma/client.js"
import { getSettings } from "#modules/admin/settings/settings.service.js"
import type { QuotationReportQuery } from "./quotation-report.schema.js"
import { quotationReport, quotationReportDetails } from "./quotation-report.service.js"

const moneyFormat = "#,##0.00"

const statusLabels: Record<string, string> = {
  active: "Active",
  cancelled: "Cancelled",
  cancelledAfterCredit: "Cancelled after credit",
  cancelledAfterPayment: "Cancelled after payment",
  creditConfirmed: "Credit confirmed",
  paymentConfirmed: "Payment confirmed",
  invoiceCreated: "Invoice created",
  expired: "Expired",
  cancelledAfterFinalized: "Cancelled after invoiced",
}

const discountTypes: Record<string, string> = { none: "", percentage: "%", fixed: "Fixed" }

type Column = Partial<ExcelJS.Column> & { money?: boolean }

const quotationColumns: Column[] = [
  { header: "Quotation No.", key: "number", width: 18 },
  { header: "Quotation date", key: "quotationDate", width: 12 },
  { header: "Valid until", key: "validUntil", width: 12 },
  { header: "Status", key: "status", width: 22 },
  { header: "Invoice No.", key: "invoice", width: 18 },
  { header: "Customer code", key: "customerCode", width: 14 },
  { header: "Customer", key: "customerName", width: 32 },
  { header: "Contact person", key: "contactPerson", width: 20 },
  { header: "Phones", key: "phones", width: 22 },
  { header: "Email", key: "email", width: 26 },
  { header: "Customer VAT No.", key: "vatNumber", width: 16 },
  { header: "Sales person", key: "salesManager", width: 20 },
  { header: "Branch", key: "branch", width: 16 },
  { header: "Delivery location", key: "deliveryLocation", width: 24 },
  { header: "Pre-ordered", key: "preOrdered", width: 11 },
  { header: "VAT method", key: "vatMethod", width: 11 },
  { header: "Subtotal", key: "subtotal", width: 15, money: true },
  { header: "Discount", key: "discountTotal", width: 14, money: true },
  { header: "VAT", key: "taxTotal", width: 14, money: true },
  { header: "Total", key: "grandTotal", width: 16, money: true },
  { header: "Lines", key: "lines", width: 7 },
  { header: "Notes", key: "notes", width: 30 },
  { header: "Terms", key: "terms", width: 30 },
  { header: "Confirmed by", key: "confirmer", width: 20 },
  { header: "Cancel reason", key: "cancelReason", width: 30 },
  { header: "Cancelled by", key: "canceller", width: 20 },
  { header: "Cancelled at", key: "cancelledAt", width: 20 },
  { header: "Created by", key: "creator", width: 20 },
  { header: "Created at", key: "createdAt", width: 20 },
]

const lineColumns: Column[] = [
  { header: "Quotation No.", key: "number", width: 18 },
  { header: "Line", key: "lineNo", width: 6 },
  { header: "Product code", key: "sku", width: 18 },
  { header: "Description", key: "description", width: 40 },
  { header: "Qty", key: "quantity", width: 7 },
  { header: "Unit price", key: "unitPrice", width: 14, money: true },
  { header: "Discount type", key: "discountType", width: 12 },
  { header: "Discount value", key: "discountValue", width: 14, money: true },
  { header: "Subtotal", key: "subtotal", width: 15, money: true },
  { header: "Discount", key: "discountAmount", width: 14, money: true },
  { header: "VAT %", key: "taxRate", width: 8 },
  { header: "VAT", key: "taxAmount", width: 14, money: true },
  { header: "Line total", key: "lineTotal", width: 16, money: true },
]

export async function quotationReportExcel(query: QuotationReportQuery) {
  const [quotations, report, { timezone }] = await Promise.all([quotationReportDetails(query), quotationReport(query), getSettings()])
  const dateTime = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, dateStyle: "short", timeStyle: "short", hourCycle: "h23" })
  const at = (date: Date | null) => (date ? dateTime.format(date) : "")
  const day = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : "")
  const amount = (value: Prisma.Decimal | null) => value?.toNumber() ?? null

  const { Workbook } = (await import("exceljs")).default
  const book = new Workbook()
  const quotationSheet = sheet(book, "Quotations", quotationColumns)
  for (const quotation of quotations) {
    quotationSheet.addRow({
      number: quotation.quotationNumber,
      quotationDate: day(quotation.quotationDate),
      validUntil: day(quotation.validUntil),
      status: statusLabels[quotation.status] ?? quotation.status,
      invoice: quotation.invoices[0]?.invoiceNumber ?? "",
      customerCode: quotation.customer.code,
      customerName: quotation.customer.name,
      contactPerson: quotation.customer.contactPerson ?? "",
      phones: quotation.customer.phones.join(", "),
      email: quotation.customer.email ?? "",
      vatNumber: quotation.customer.vatNumber ?? "",
      salesManager: quotation.salesManager.name,
      branch: quotation.branch.name,
      deliveryLocation: quotation.deliveryLocation ?? "",
      preOrdered: quotation.isPreOrdered ? "Yes" : "",
      vatMethod: quotation.vatMethod,
      subtotal: amount(quotation.subtotal),
      discountTotal: amount(quotation.discountTotal),
      taxTotal: amount(quotation.taxTotal),
      grandTotal: amount(quotation.grandTotal),
      lines: quotation.items.length,
      notes: quotation.notes ?? "",
      terms: quotation.terms ?? "",
      confirmer: quotation.confirmedBy?.name ?? "",
      cancelReason: quotation.cancelReason ?? "",
      canceller: quotation.canceller?.name ?? "",
      cancelledAt: at(quotation.cancelledAt),
      creator: quotation.creator?.name ?? "",
      createdAt: at(quotation.createdAt),
    })
  }
  const totals = quotationSheet.addRow({
    number: `Total: ${report.totals.quotations} quotations`,
    subtotal: report.totals.subtotal.toNumber(),
    discountTotal: report.totals.discount.toNumber(),
    taxTotal: report.totals.vat.toNumber(),
    grandTotal: report.totals.total.toNumber(),
  })
  totals.font = { bold: true }

  const lineSheet = sheet(book, "Lines", lineColumns)
  for (const quotation of quotations) {
    for (const line of quotation.items) {
      lineSheet.addRow({
        number: quotation.quotationNumber,
        lineNo: line.lineNo,
        sku: line.product.sku,
        description: line.description,
        quantity: line.quantity,
        unitPrice: amount(line.unitPrice),
        discountType: discountTypes[line.discountType] ?? line.discountType,
        discountValue: amount(line.discountValue),
        subtotal: amount(line.subtotal),
        discountAmount: amount(line.discountAmount),
        taxRate: line.taxRate.toNumber(),
        taxAmount: amount(line.taxAmount),
        lineTotal: amount(line.lineTotal),
      })
    }
  }

  return Buffer.from(await book.xlsx.writeBuffer())
}

function sheet(book: ExcelJS.Workbook, name: string, columns: Column[]) {
  const result = book.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] })
  result.columns = columns.map(({ money, ...column }) => (money ? { ...column, style: { numFmt: moneyFormat } } : column))
  result.getRow(1).font = { bold: true }
  return result
}
