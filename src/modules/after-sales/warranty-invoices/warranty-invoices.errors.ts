import type { InvoiceStatus } from "#generated/prisma/client.js"
import { AppError } from "#http/errors.js"
import { STATUS_WORDS } from "#modules/after-sales/repair-invoices/repair-invoices.rules.js"

export class WarrantyInvoiceStatusError extends AppError {
  constructor(number: string, status: InvoiceStatus, action: string) {
    super(409, "WARRANTY_INVOICE_STATUS", `${number} is ${STATUS_WORDS[status]}, so it can't be ${action}`, { status })
  }
}

/** A claim has at most one invoice that isn't cancelled (Invoice_warrantyClaimId_live_key). */
export class WarrantyInvoiceExistsError extends AppError {
  constructor(troubleshootNumber: string, invoiceNumber: string) {
    super(409, "WARRANTY_INVOICE_EXISTS", `${troubleshootNumber} already has warranty invoice ${invoiceNumber}`, { invoiceNumber })
  }
}

/** A line's warranty choice no longer holds when finalizing (the rest of the faulty unit's warranty ran out meanwhile). */
export class WarrantyChoiceError extends AppError {
  constructor(message: string) {
    super(409, "WARRANTY_CHOICE", message)
  }
}
