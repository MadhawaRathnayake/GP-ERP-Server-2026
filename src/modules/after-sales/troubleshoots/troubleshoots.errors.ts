import type { TroubleshootStatus } from "#generated/prisma/client.js"
import { AppError } from "#http/errors.js"
import { STATUS_WORDS } from "./troubleshoots.rules.js"

/** The troubleshoot's status doesn't allow the action (troubleshoots.rules.ts, STATUSES_FOR). */
export class TroubleshootStatusError extends AppError {
  constructor(number: string, status: TroubleshootStatus, action: string) {
    super(409, "TROUBLESHOOT_STATUS", `${number} is ${STATUS_WORDS[status]}, so it can't be ${action}`, { status })
  }
}

/** A unit can be on one open warranty claim at a time. */
export class UnitAlreadyClaimedError extends AppError {
  constructor(serialNumber: string, troubleshootNumber: string) {
    super(409, "UNIT_ALREADY_CLAIMED", `${serialNumber} already has an open warranty claim, ${troubleshootNumber}`, {
      serialNumber,
      troubleshootNumber,
    })
  }
}

/** A unit replaced on an issued claim was taken back: it can't be claimed again. */
export class UnitReplacedError extends AppError {
  constructor(serialNumber: string) {
    super(409, "UNIT_REPLACED", `${serialNumber} was already replaced under warranty: claim its replacement unit instead`, { serialNumber })
  }
}

/** The claim has a warranty invoice that isn't cancelled, so its fee and its cancel go through that invoice. */
export class ClaimInvoicedError extends AppError {
  constructor(troubleshootNumber: string, invoiceNumber: string, action: string) {
    super(409, "CLAIM_INVOICED", `${troubleshootNumber} has warranty invoice ${invoiceNumber}: ${action}`, { invoiceNumber })
  }
}

/** The server has no SMTP settings (.env), so it can't send email. */
export class EmailNotSetUpError extends AppError {
  constructor() {
    super(503, "EMAIL_NOT_SET_UP", "The server isn't set up to send email yet: ask your administrator")
  }
}

/** The mail server refused or didn't answer; nothing was saved. */
export class EmailNotSentError extends AppError {
  constructor(reason: string) {
    super(502, "EMAIL_NOT_SENT", `The email wasn't sent (${reason}). Nothing changed: try again`)
  }
}
