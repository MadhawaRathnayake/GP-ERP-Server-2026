import type { InvoiceStatus } from "#generated/prisma/client.js"
import { AppError } from "#http/errors.js"
import { STATUS_WORDS } from "./repair-invoices.rules.js"

export class RepairInvoiceStatusError extends AppError {
  constructor(number: string, status: InvoiceStatus, action: string) {
    super(409, "REPAIR_INVOICE_STATUS", `${number} is ${STATUS_WORDS[status]}, so it can't be ${action}`, { status })
  }
}

export class ConfirmationMismatchError extends AppError {
  constructor(message: string) {
    super(409, "CONFIRMATION_MISMATCH", message)
  }
}

/** A repair has at most one invoice that isn't cancelled (Invoice_repairId_live_key). */
export class RepairInvoiceExistsError extends AppError {
  constructor(repairNumber: string, invoiceNumber: string) {
    super(409, "REPAIR_INVOICE_EXISTS", `${repairNumber} already has invoice ${invoiceNumber}`, { invoiceNumber })
  }
}
