import { AppError } from "#http/errors.js"

/** A quotation that has an invoice can only be cancelled (once that invoice is); one cancelled after it never changes. */
export class QuotationInvoicedError extends AppError {
  constructor(id: number) {
    super(409, "QUOTATION_INVOICED", `Quotation ${id} has an invoice, so it can only be cancelled, once that invoice is cancelled`)
  }
}

/** Rule 4 of docs/decisions/document-lifecycles.md: no document points to a cancelled source while it is still alive. */
export class QuotationInvoiceNotCancelledError extends AppError {
  constructor(invoiceNumber: string) {
    super(409, "INVOICE_NOT_CANCELLED", `Invoice ${invoiceNumber} has already been created. Cancel it before cancelling this quotation.`)
  }
}

/** Someone tried to change the details or lines of, or delete, a quotation that isn't active. Its status can still change. */
export class QuotationNotActiveError extends AppError {
  constructor(id: number) {
    super(409, "QUOTATION_NOT_ACTIVE", `Quotation ${id} isn't active or expired, so only its status can change`)
  }
}
