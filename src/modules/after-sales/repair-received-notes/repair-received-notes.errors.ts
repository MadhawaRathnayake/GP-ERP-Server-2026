import type { RepairReceivedNoteStatus } from "#generated/prisma/client.js"
import { AppError } from "#http/errors.js"
import { STATUS_WORDS } from "./repair-received-notes.rules.js"

/** The note's status doesn't allow the action (repair-received-notes.rules.ts, STATUSES_FOR). */
export class RepairReceivedNoteStatusError extends AppError {
  constructor(number: string, status: RepairReceivedNoteStatus, action: string) {
    super(409, "REPAIR_RECEIVED_NOTE_STATUS", `${number} is ${STATUS_WORDS[status]}, so it can't be ${action}`, { status })
  }
}

/** A unit can be in for repair on one open note at a time. */
export class ItemAlreadyInRepairError extends AppError {
  constructor(serialNumber: string, repairReceivedNoteNumber: string) {
    super(409, "ITEM_ALREADY_IN_REPAIR", `${serialNumber} is already in for repair on ${repairReceivedNoteNumber}`, {
      serialNumber,
      repairReceivedNoteNumber,
    })
  }
}
