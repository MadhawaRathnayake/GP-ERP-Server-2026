import type { RepairReceivedNoteStatus } from "#generated/prisma/client.js"

// The rules of a repair received note (docs/plans/after-sales.md §3.1, §5.1), each in one place so the technical team's
// review (step 16) can change it cheaply. The note is the head of its repair job (plan D20): its status is the job's.

/** What each action needs the note's status to be. */
export const STATUSES_FOR = {
  edit: ["received"],
  confirm: ["received"],
  createRepair: ["repairConfirmed"],
  // Any step before it is issued; an issued job's invoice is cancelled first (and a job with a draft invoice is refused
  // in the service: modules/after-sales/repair-invoices).
  cancel: ["received", "repairConfirmed", "repairCreated", "repairCompleted"],
  reopen: ["cancelled"],
} as const satisfies Record<string, readonly RepairReceivedNoteStatus[]>

export type RepairReceivedNoteAction = keyof typeof STATUSES_FOR

/** Whether `action` is allowed on a note in `status`. */
export const allows = (action: RepairReceivedNoteAction, status: RepairReceivedNoteStatus) =>
  (STATUSES_FOR[action] as readonly RepairReceivedNoteStatus[]).includes(status)

/** The item is still with the technical team: in a list's window however old, and can't be taken in again meanwhile. */
export const OPEN_STATUSES: RepairReceivedNoteStatus[] = ["received", "repairConfirmed", "repairCreated", "repairCompleted"]

/** A status in plain words, for messages. */
export const STATUS_WORDS: Record<RepairReceivedNoteStatus, string> = {
  received: "received",
  repairConfirmed: "confirmed for repair",
  repairCreated: "being repaired",
  repairCompleted: "repaired",
  issued: "issued",
  cancelled: "cancelled",
}

/**
 * Where reopening a cancelled job takes it (plan D20): back to the status it was cancelled at, except that a job whose
 * repair was completed comes back with the repair in progress (cancelling put its parts back in stock, so they are held
 * and scanned again, and it is completed again). `cancelledAt` is null for a note cancelled before the job's history
 * was kept (it never had a repair): then it goes back to confirmed if it was confirmed, else to received.
 */
export function reopenStatus(cancelledAt: RepairReceivedNoteStatus | null, wasConfirmed: boolean): RepairReceivedNoteStatus {
  if (cancelledAt === null) return wasConfirmed ? "repairConfirmed" : "received"
  return cancelledAt === "repairCompleted" ? "repairCreated" : cancelledAt
}

/** Who the item belongs to, and the invoice it was sold on. */
export interface CustomerFields {
  isNonGp: boolean
  customerId: string | null
  customerName: string | null
  customerPhone: string | null
  customerAddress: string | null
  customerEmail: string | null
  oldInvoiceId: number | null
}

/**
 * Why the customer fields don't fit the kind of item, as { field: message }; empty when they do. A GP item (bought from
 * Gunda Power) has a customer picked from the customers and nothing typed; a non-GP item (bought elsewhere) has the
 * customer typed, at least a name and a phone, and no GP invoice. The database's RepairReceivedNote_customer_check holds
 * the customer part too.
 */
export function customerProblems(fields: CustomerFields) {
  const problems: Partial<Record<keyof CustomerFields, string>> = {}
  if (fields.isNonGp) {
    if (fields.customerId !== null) problems.customerId = "A non-GP item's customer is typed, not picked"
    if (fields.customerName === null) problems.customerName = "Type the customer's name"
    if (fields.customerPhone === null) problems.customerPhone = "Type the customer's phone number"
    if (fields.oldInvoiceId !== null) problems.oldInvoiceId = "A non-GP item wasn't sold on a Gunda Power invoice"
  } else {
    if (fields.customerId === null) problems.customerId = "Pick the customer"
    for (const field of ["customerName", "customerPhone", "customerAddress", "customerEmail"] as const) {
      if (fields[field] !== null) problems[field] = "A GP item's customer is picked from the customers, not typed"
    }
  }
  return problems
}

/** Who brought a GP item in, when it isn't the customer (an end user claiming on a dealer's sale). */
export interface RequesterFields {
  isNonGp: boolean
  requesterName: string | null
  requesterPhone: string | null
  requesterAddress: string | null
  requesterNote: string | null
}

/**
 * Why the requester fields don't fit, as { field: message }; empty when they do. They are for a GP item brought in by
 * someone other than its customer: the name is required when any is given; a non-GP item's customer is already the
 * person who brought it. The database's RepairReceivedNote_requester_check holds the same.
 */
export function requesterProblems(fields: RequesterFields) {
  const problems: Partial<Record<keyof RequesterFields, string>> = {}
  const given = [fields.requesterName, fields.requesterPhone, fields.requesterAddress, fields.requesterNote].some((value) => value !== null)
  if (fields.isNonGp && given) problems.requesterName = "A non-GP item's customer is the person who brought it: type them as the customer"
  else if (given && fields.requesterName === null) problems.requesterName = "Type the name of the person who brought it"
  return problems
}
