import { AppError } from "#http/errors.js"

/** The quotation already has an invoice that isn't cancelled. */
export class InvoiceExistsError extends AppError {
  constructor(quotationId: number) {
    super(409, "INVOICE_EXISTS", `Quotation ${quotationId} already has an invoice`)
  }
}

/** Only a payment- or credit-confirmed quotation can be invoiced. */
export class QuotationNotConfirmedError extends AppError {
  constructor(quotationId: number) {
    super(409, "QUOTATION_NOT_CONFIRMED", `Quotation ${quotationId} isn't payment- or credit-confirmed, so it can't be invoiced`)
  }
}

/** Editing and finalizing are for drafts and prepared invoices only. */
export class InvoiceNotDraftError extends AppError {
  constructor(id: number) {
    super(409, "INVOICE_NOT_DRAFT", `Invoice ${id} is already finalized or cancelled, so it can't be changed or finalized`)
  }
}

export class InvoiceCancelledError extends AppError {
  constructor(id: number) {
    super(409, "INVOICE_CANCELLED", `Invoice ${id} is already cancelled`)
  }
}

export interface StockShortage {
  productId: string
  sku: string
  needed: number
  available: number
}

/** An invoice can't be made for more than is available. */
export class InsufficientStockError extends AppError {
  constructor(shortages: StockShortage[]) {
    const list = shortages.map(({ sku, needed, available }) => `${sku} (needs ${needed}, ${available} available)`).join(", ")
    super(409, "INSUFFICIENT_STOCK", `Not enough stock: ${list}`, { shortages })
  }
}

/** Finalizing needs a serial for every unit of every serial-tracked line, scanned on the draft. */
export class SerialsMissingError extends AppError {
  constructor(lines: { sku: string; quantity: number; scanned: number }[]) {
    const list = lines.map(({ sku, quantity, scanned }) => `${sku} (${scanned} of ${quantity} scanned)`).join(", ")
    super(409, "SERIALS_MISSING", `Scan a serial number for every unit first: ${list}`, { lines })
  }
}

/** No unit, accessory or pallet has the scanned code. */
export class SerialNotFoundError extends AppError {
  constructor(code: string) {
    super(404, "SERIAL_NOT_FOUND", `No unit, accessory or pallet has the number ${code}`)
  }
}

/** The scanned unit can't go on this invoice: another product, already scanned, on another invoice, not in stock, … */
export class SerialNotAvailableError extends AppError {
  constructor(reason: string) {
    super(409, "SERIAL_NOT_AVAILABLE", reason)
  }
}

/** A repair invoice is made, changed, finalized and cancelled through its own routes (POST /repair-invoices/…). */
export class RepairInvoiceError extends AppError {
  constructor(id: number) {
    super(409, "REPAIR_INVOICE", `Invoice ${id} is a repair invoice: open it from Repair invoices`)
  }
}

export class WarrantyInvoiceError extends AppError {
  constructor(id: number) {
    super(409, "WARRANTY_INVOICE", `Invoice ${id} is a warranty claim's invoice: open it from Warranty invoices`)
  }
}

/** An invoice imported from the old system can't be cancelled here: its stock and units are as the old system left them. */
export class InvoiceImportedError extends AppError {
  constructor(id: number) {
    super(409, "INVOICE_IMPORTED", `Invoice ${id} was imported from the old system, so it can't be changed here`)
  }
}

/** A request to cancel the invoice waits for a decision: nothing else may change it, and it can't be asked again. */
export class InvoiceCancelRequestedError extends AppError {
  constructor(id: number) {
    super(409, "INVOICE_CANCEL_REQUESTED", `Invoice ${id} has a request to cancel it waiting for a decision`)
  }
}

/** Approving, rejecting or withdrawing needs a request waiting for a decision. */
export class NoCancelRequestError extends AppError {
  constructor(id: number) {
    super(409, "NO_CANCEL_REQUEST", `Invoice ${id} has no request to cancel it waiting for a decision`)
  }
}

/** A sales invoice is finalized only once prepared: its units scanned and someone named as the one who prepared its goods. */
export class ItemPreparerRequiredError extends AppError {
  constructor(id: number) {
    super(409, "ITEM_PREPARER_REQUIRED", `Invoice ${id} needs an item preparer before it can be finalized`)
  }
}

/** Rule 4 of docs/decisions/document-lifecycles.md: no document points to a cancelled source while it is still alive. */
export class DeliveryNoteNotCancelledError extends AppError {
  constructor(deliveryNoteNumber: string) {
    super(409, "DELIVERY_NOTE_NOT_CANCELLED", `Delivery note ${deliveryNoteNumber} has already been created. Cancel it before cancelling this invoice.`)
  }
}

export class InvoiceNotFinalizedError extends AppError {
  constructor(id: number) {
    super(409, "INVOICE_NOT_FINALIZED", `Invoice ${id} isn't finalized, so it can't have a delivery note`)
  }
}

export class DeliveryNoteExistsError extends AppError {
  constructor(deliveryNoteNumber: string) {
    super(409, "DELIVERY_NOTE_EXISTS", `Delivery note ${deliveryNoteNumber} is already made for this invoice. Cancel it first to make a new one.`)
  }
}

/** Only the one who asked to cancel may withdraw the request; an approver rejects it instead. */
export class NotCancelRequesterError extends AppError {
  constructor(id: number) {
    super(403, "NOT_CANCEL_REQUESTER", `Only the one who asked to cancel invoice ${id} may withdraw the request: reject it instead`)
  }
}
