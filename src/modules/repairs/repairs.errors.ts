import type { RepairStatus } from "#generated/prisma/client.js"
import { AppError } from "#http/errors.js"
import { STATUS_WORDS } from "./repairs.rules.js"

/** The repair's status doesn't allow the action (repairs.rules.ts, STATUSES_FOR). */
export class RepairStatusError extends AppError {
  constructor(number: string, status: RepairStatus, action: string) {
    super(409, "REPAIR_STATUS", `${number} is ${STATUS_WORDS[status]}, so it can't be ${action}`, { status })
  }
}

/** A repair received note has at most one repair, ever (plan D20): a cancelled one is reopened, not made again. */
export class RepairExistsError extends AppError {
  constructor(repairReceivedNoteNumber: string, repairNumber: string) {
    super(409, "REPAIR_EXISTS", `${repairReceivedNoteNumber} already has repair ${repairNumber}`, { repairNumber })
  }
}

/** A repair with an invoice that isn't cancelled can't be reopened, nor its job cancelled: the invoice is cancelled first. */
export class RepairInvoicedError extends AppError {
  constructor(repairNumber: string, invoiceNumber: string) {
    super(409, "REPAIR_INVOICED", `${repairNumber} has invoice ${invoiceNumber}: cancel the invoice first`, { invoiceNumber })
  }
}
