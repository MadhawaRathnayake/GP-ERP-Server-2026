// exceljs is loaded on the first export, not at startup: it is slow to import and the server must start fast.
import type ExcelJS from "exceljs"
import type { Prisma } from "#generated/prisma/client.js"
import { getSettings } from "#modules/admin/settings/settings.service.js"
import type { ItemReportQuery } from "./item-report.schema.js"
import { itemReport, itemReportDetails } from "./item-report.service.js"

const moneyFormat = "#,##0.00"

type Column = Partial<ExcelJS.Column> & { money?: boolean }

const columns: Column[] = [
  { header: "Invoice No", key: "number", width: 18 },
  { header: "Invoice Date", key: "date", width: 12 },
  { header: "Sales Person", key: "salesPerson", width: 20 },
  { header: "Customer Name", key: "customer", width: 32 },
  { header: "SKU", key: "sku", width: 18 },
  { header: "Item Description", key: "description", width: 40 },
  { header: "Product Name", key: "productName", width: 32 },
  { header: "Category", key: "category", width: 18 },
  { header: "Cost Price (LKR)", key: "unitCost", width: 15, money: true },
  { header: "Price (LKR)", key: "unitPrice", width: 15, money: true },
  { header: "Quantity", key: "quantity", width: 9 },
  { header: "Discount", key: "discount", width: 12, money: true },
  { header: "Total Discount (LKR)", key: "discountAmount", width: 15, money: true },
  { header: "Sub Total (LKR)", key: "subtotal", width: 16, money: true },
  { header: "VAT 18 % (LKR)", key: "taxAmount", width: 15, money: true },
  { header: "Total Invoice Value with VAT (LKR)", key: "lineTotal", width: 18, money: true },
]

export async function itemReportExcel(query: ItemReportQuery) {
  const [lines, report, { timezone }] = await Promise.all([itemReportDetails(query), itemReport(query), getSettings()])
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, dateStyle: "short" })
  const amount = (value: Prisma.Decimal) => value.toNumber()

  const { Workbook } = (await import("exceljs")).default
  const book = new Workbook()
  const sheet = book.addWorksheet("Items", { views: [{ state: "frozen", ySplit: 1 }] })
  sheet.columns = columns.map(({ money, ...column }) => (money ? { ...column, style: { numFmt: moneyFormat } } : column))
  sheet.getRow(1).font = { bold: true }
  for (const line of lines) {
    sheet.addRow({
      number: line.invoice.invoiceNumber ?? "",
      date: line.invoice.finalizedAt ? day.format(line.invoice.finalizedAt) : "",
      salesPerson: line.invoice.salesManager.name,
      customer: line.invoice.customer.name,
      sku: line.product.sku,
      description: line.description,
      productName: line.product.title,
      category: line.product.category.name,
      unitCost: amount(line.unitCost),
      unitPrice: amount(line.unitPrice),
      quantity: line.quantity,
      discount:
        line.discountType === "percentage"
          ? `${line.discountValue.toString()}%`
          : line.discountType === "fixed"
            ? amount(line.discountValue)
            : "",
      discountAmount: amount(line.discountAmount),
      subtotal: amount(line.subtotal),
      taxAmount: amount(line.taxAmount),
      lineTotal: amount(line.lineTotal),
    })
  }
  const totals = sheet.addRow({
    number: `Total: ${report.totals.lines} lines`,
    quantity: report.totals.quantity,
    discountAmount: report.totals.discount.toNumber(),
    subtotal: report.totals.subtotal.toNumber(),
    taxAmount: report.totals.vat.toNumber(),
    lineTotal: report.totals.total.toNumber(),
  })
  totals.font = { bold: true }

  return Buffer.from(await book.xlsx.writeBuffer())
}
