import type { TroubleshootStatus } from "#generated/prisma/client.js"

// The rules of a troubleshoot (docs/plans/after-sales.md §3.2, §5.1), each in one place so the technical team's review
// (step 16) can change it cheaply.

/** What each action needs the troubleshoot's status to be. */
export const STATUSES_FOR = {
  // Until the customer is emailed: the report and the letter may still be corrected.
  edit: ["inProgress", "replacementConfirmed"],
  confirmReplacement: ["inProgress"],
  // emailSent: sent again (e.g. to another address).
  sendEmail: ["replacementConfirmed", "emailSent"],
  // Also refused while it has a warranty invoice that isn't cancelled: the fee is then the invoice's.
  setFee: ["inProgress", "replacementConfirmed", "emailSent"],
  // Also refused while it has a warranty invoice that isn't cancelled: cancel that first.
  cancel: ["inProgress", "replacementConfirmed", "emailSent"],
  // Its warranty invoice (modules/warranty-invoices, D5).
  createInvoice: ["emailSent"],
  // Nothing has happened yet; after that, it is cancelled so the history stays.
  delete: ["inProgress"],
} as const satisfies Record<string, readonly TroubleshootStatus[]>

export type TroubleshootAction = keyof typeof STATUSES_FOR

/** Whether `action` is allowed on a troubleshoot in `status`. */
export const allows = (action: TroubleshootAction, status: TroubleshootStatus) =>
  (STATUSES_FOR[action] as readonly TroubleshootStatus[]).includes(status)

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
