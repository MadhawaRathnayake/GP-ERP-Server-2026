// exceljs is loaded on the first export, not at startup: it is slow to import and the server must start fast.
import type ExcelJS from "exceljs"
import type { Prisma } from "#generated/prisma/client.js"
import { getSettings } from "#modules/admin/settings/settings.service.js"
import type { InvoiceReportQuery } from "./invoice-report.schema.js"
import { invoiceReport, invoiceReportDetails } from "./invoice-report.service.js"

const moneyFormat = "#,##0.00"

const paymentMethods: Record<string, string> = { cash: "Cash", credit: "Credit", cheque: "Cheque", bankTransfer: "Bank Transfer" }

const statusWords: Record<string, string> = {
  draft: "Draft",
  prepared: "Prepared",
  paymentConfirmed: "Payment confirmed",
  creditConfirmed: "Credit confirmed",
  finalized: "Finalized",
  cancelled: "Cancelled",
  cancelledAfterPrepared: "Cancelled after prepared",
  cancelledAfterFinalized: "Cancelled after finalized",
}

const discountTypes: Record<string, string> = { none: "", percentage: "%", fixed: "Fixed" }

type Column = Partial<ExcelJS.Column> & { money?: boolean }

const invoiceColumns: Column[] = [
  { header: "Invoice No.", key: "number", width: 18 },
  { header: "Type", key: "type", width: 10 },
  { header: "Invoice date", key: "finalizedAt", width: 20 },
  { header: "Due date", key: "dueDate", width: 12 },
  { header: "Status", key: "status", width: 24 },
  { header: "Quotation No.", key: "quotation", width: 18 },
  { header: "Customer code", key: "customerCode", width: 14 },
  { header: "Customer", key: "customerName", width: 32 },
  { header: "Contact person", key: "contactPerson", width: 20 },
  { header: "Phones", key: "phones", width: 22 },
  { header: "Email", key: "email", width: 26 },
  { header: "Customer VAT No.", key: "vatNumber", width: 16 },
  { header: "Sales person", key: "salesManager", width: 20 },
  { header: "Items prepared by", key: "itemPreparer", width: 20 },
  { header: "Branch", key: "branch", width: 16 },
  { header: "Payment method", key: "paymentMethod", width: 15 },
  { header: "Payment details", key: "paymentDetails", width: 24 },
  { header: "Delivery location", key: "deliveryLocation", width: 24 },
  { header: "VAT method", key: "vatMethod", width: 11 },
  { header: "Service charge", key: "serviceCharge", width: 15, money: true },
  { header: "Subtotal", key: "subtotal", width: 15, money: true },
  { header: "Discount", key: "discountTotal", width: 14, money: true },
  { header: "VAT", key: "taxTotal", width: 14, money: true },
  { header: "Total", key: "grandTotal", width: 16, money: true },
  { header: "Lines", key: "lines", width: 7 },
  { header: "Notes", key: "notes", width: 30 },
  { header: "Finalized by", key: "finalizer", width: 20 },
  { header: "Created by", key: "creator", width: 20 },
  { header: "Created at", key: "createdAt", width: 20 },
]

const invoiceTypes = { sales: "Sales", service: "Service", warranty: "Warranty" } as const

const lineColumns: Column[] = [
  { header: "Invoice No.", key: "number", width: 18 },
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
  { header: "Warranty (months)", key: "warrantyMonths", width: 10 },
]

export async function invoiceReportExcel(query: InvoiceReportQuery) {
  const [invoices, report, { timezone }] = await Promise.all([invoiceReportDetails(query), invoiceReport(query), getSettings()])
  const dateTime = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, dateStyle: "short", timeStyle: "short", hourCycle: "h23" })
  const at = (date: Date | null) => (date ? dateTime.format(date) : "")
  const amount = (value: Prisma.Decimal | null) => value?.toNumber() ?? null

  const { Workbook } = (await import("exceljs")).default
  const book = new Workbook()
  const invoiceSheet = sheet(book, "Invoices", invoiceColumns)
  for (const invoice of invoices) {
    invoiceSheet.addRow({
      number: invoice.invoiceNumber,
      type: invoiceTypes[invoice.type],
      finalizedAt: at(invoice.finalizedAt),
      dueDate: invoice.dueDate.toISOString().slice(0, 10),
      status: statusWords[invoice.status] ?? invoice.status,
      quotation: invoice.quotation?.quotationNumber ?? "",
      customerCode: invoice.customer.code,
      customerName: invoice.customer.name,
      contactPerson: invoice.customer.contactPerson ?? "",
      phones: invoice.customer.phones.join(", "),
      email: invoice.customer.email ?? "",
      vatNumber: invoice.customer.vatNumber ?? "",
      salesManager: invoice.salesManager.name,
      itemPreparer: invoice.itemPreparer?.name ?? "",
      branch: invoice.branch.name,
      paymentMethod: invoice.paymentMethod ? paymentMethods[invoice.paymentMethod] : "",
      paymentDetails: invoice.paymentDetails ?? "",
      deliveryLocation: invoice.deliveryLocation ?? "",
      vatMethod: invoice.vatMethod,
      serviceCharge: amount(invoice.serviceCharge),
      subtotal: amount(invoice.subtotal),
      discountTotal: amount(invoice.discountTotal),
      taxTotal: amount(invoice.taxTotal),
      grandTotal: amount(invoice.grandTotal),
      lines: invoice.items.length,
      notes: invoice.notes ?? "",
      finalizer: invoice.finalizer?.name ?? "",
      creator: invoice.creator?.name ?? "",
      createdAt: at(invoice.createdAt),
    })
  }
  const totals = invoiceSheet.addRow({
    number: `Total: ${report.totals.invoices} invoices`,
    subtotal: report.totals.subtotal.toNumber(),
    discountTotal: report.totals.discount.toNumber(),
    taxTotal: report.totals.vat.toNumber(),
    grandTotal: report.totals.total.toNumber(),
  })
  totals.font = { bold: true }

  const lineSheet = sheet(book, "Lines", lineColumns)
  for (const invoice of invoices) {
    for (const line of invoice.items) {
      lineSheet.addRow({
        number: invoice.invoiceNumber,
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
        warrantyMonths: line.warrantyMonths,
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
