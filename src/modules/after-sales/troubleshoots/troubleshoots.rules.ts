import type { TroubleshootStatus } from "#generated/prisma/client.js"

// The rules of a troubleshoot (docs/plans/after-sales.md §3.2, §5.1), each in one place so the technical team's review
// (step 16) can change it cheaply.

/** What each action needs the troubleshoot's status to be. */
export const STATUSES_FOR = {
  // Until the customer is emailed: the report and the letter may still be corrected. Also refused while it has a
  // warranty invoice that isn't cancelled: the invoice was made from it.
  edit: ["inProgress", "replacementConfirmed"],
  confirmReplacement: ["inProgress"],
  // Any time from Confirm Replacement on (D28), once: sending it again needs TROUBLESHOOTS.RESEND_EMAIL.
  sendEmail: ["replacementConfirmed", "emailSent", "invoiced", "issued"],
  // Also refused while it has a warranty invoice that isn't cancelled: the fee is then the invoice's.
  setFee: ["inProgress", "replacementConfirmed", "emailSent"],
  // Also refused while it has a warranty invoice that isn't cancelled: cancel that first.
  cancel: ["inProgress", "replacementConfirmed", "emailSent"],
  // Its warranty invoice (modules/after-sales/warranty-invoices, D5), emailed or not (D28). Also what finalizing it needs.
  createInvoice: ["replacementConfirmed", "emailSent"],
  // Nothing has happened yet; after that, it is cancelled so the history stays.
  delete: ["inProgress"],
} as const satisfies Record<string, readonly TroubleshootStatus[]>

export type TroubleshootAction = keyof typeof STATUSES_FOR

/** Whether `action` is allowed on a troubleshoot in `status`. */
export const allows = (action: TroubleshootAction, status: TroubleshootStatus) =>
  (STATUSES_FOR[action] as readonly TroubleshootStatus[]).includes(status)

/** The status sending the replacement email gives a claim (D28): emailSent while it waits for its invoice, else its own. */
export const statusAfterEmail = (status: TroubleshootStatus): TroubleshootStatus => (status === "replacementConfirmed" ? "emailSent" : status)

/** Where a claim waits for its invoice, emailed or not (D28): Reverse issue takes it back there. */
export const awaitingInvoice = (emailSentAt: Date | null): TroubleshootStatus => (emailSentAt === null ? "replacementConfirmed" : "emailSent")

/** The claim is still open: in a list's window however old, and its unit can't be claimed again meanwhile. */
export const OPEN_STATUSES: TroubleshootStatus[] = ["inProgress", "replacementConfirmed", "emailSent", "invoiced"]

/** A status in plain words, for messages. */
export const STATUS_WORDS: Record<TroubleshootStatus, string> = {
  inProgress: "in progress",
  replacementConfirmed: "confirmed for replacement",
  emailSent: "emailed to the customer",
  invoiced: "invoiced",
  issued: "issued",
  cancelled: "cancelled",
}

/** Who the unit belongs to. */
export interface CustomerFields {
  isNonGp: boolean
  customerId: string | null
  customerName: string | null
  customerPhone: string | null
  customerEmail: string | null
  oldInvoiceId: number | null
  serialNumber: string | null
}

/**
 * Why the customer fields don't fit the kind of unit, as { field: message }; empty when they do. A GP unit (bought from
 * Gunda Power) has a customer picked from the customers, nothing typed, and its serial; a non-GP unit (bought elsewhere)
 * has the customer typed, at least a name and a phone, and no GP invoice. The database's Troubleshoot_customer_check
 * holds the same.
 */
export function customerProblems(fields: CustomerFields) {
  const problems: Partial<Record<keyof CustomerFields, string>> = {}
  if (fields.isNonGp) {
    if (fields.customerId !== null) problems.customerId = "A non-GP unit's customer is typed, not picked"
    if (fields.customerName === null) problems.customerName = "Type the customer's name"
    if (fields.customerPhone === null) problems.customerPhone = "Type the customer's phone number"
    if (fields.oldInvoiceId !== null) problems.oldInvoiceId = "A non-GP unit wasn't sold on a Gunda Power invoice"
  } else {
    if (fields.customerId === null) problems.customerId = "Pick the customer"
    if (fields.serialNumber === null) problems.serialNumber = "Type the faulty unit's serial number"
    for (const field of ["customerName", "customerPhone", "customerEmail"] as const) {
      if (fields[field] !== null) problems[field] = "A GP unit's customer is picked from the customers, not typed"
    }
  }
  return problems
}
