import { z } from "zod"
import { dateOnly } from "#http/fields.js"
import { pageQuery, pageResult, documentListLimit, onlySearchesAbove100, searchText } from "#http/pagination.js"
import { referenceLink } from "#modules/sales/quotations/quotations.schema.js"
import { serialItemStatus, serialNumberText } from "#modules/warehouse/serial-items/serial-items.schema.js"
import { customerProblems, requesterProblems, type CustomerFields, type RequesterFields } from "./repair-received-notes.rules.js"

const customerId = z.string().regex(/^CUST\d{6,}$/, "Must be a customer id like CUST000001")
const productId = z.string().regex(/^PROD\d{6,}$/, "Must be a product id like PROD000001")
const userId = z.string().regex(/^USER\d{5,}$/, "Must be a user id like USER00001")
// Integer ids: anything above 2^31 − 1 can't exist (and would fail in Prisma, not 404).
const intId = z.coerce.number().int().positive().max(2147483647)
const text = (max: number) => z.string().trim().min(1).max(max)

/** A moment with its offset, e.g. 2026-12-06T09:30:00+05:30. */
const dateTime = z
  .codec(z.iso.datetime({ offset: true }), z.date(), {
    decode: (moment) => new Date(moment),
    encode: (date) => date.toISOString(),
  })
  .meta({ type: "string", format: "date-time", example: "2026-12-06T09:30:00+05:30" })

export const repairReceivedNoteIdParams = z.object({ id: intId })

export const repairReceivedNoteStatus = z
  .enum(["received", "repairConfirmed", "repairCreated", "repairCompleted", "issued", "cancelled"])
  .describe(
    "The repair job's status: received → repairConfirmed (Confirm Repair) → repairCreated (its repair made) → " +
      "repairCompleted (the repair completed) → issued (its repair invoice finalized; back to repairCompleted when " +
      "that is cancelled); cancelled, with a reason, from any but issued, and reopened back",
  )

/** One step of a repair job's history (oldest first). */
export const repairJobEvent = z.object({
  id: z.number().int(),
  action: z
    .enum([
      "received",
      "confirmed",
      "repairCreated",
      "repairCompleted",
      "repairReopened",
      "cancelled",
      "reopened",
      "invoiceCreated",
      "issued",
      "invoiceCancelled",
      "paymentConfirmed",
      "creditConfirmed",
      "confirmationUndone",
    ])
    .describe(
      "repairReopened: a completed repair back in progress; reopened: a cancelled job back where it was; " +
        "invoiceCreated / paymentConfirmed / creditConfirmed / confirmationUndone / issued / invoiceCancelled: its " +
        "repair invoice made, confirmed, back to draft, finalized, cancelled",
    ),
  repairId: z.number().int().nullable().describe("Set when it was about the repair"),
  fromStatus: repairReceivedNoteStatus.nullable().describe("The job's status before; null when the note was saved"),
  toStatus: repairReceivedNoteStatus,
  reason: z.string().nullable().describe("Why: set on repairReopened, cancelled, reopened and invoiceCancelled"),
  creator: z.object({ id: z.string(), name: z.string() }).nullable(),
  createdAt: z.date(),
})

const person = z.object({ id: z.string(), name: z.string() })

/** A unit the system knows: what it is, the invoice it was sold on, and its warranty. */
export const serialUnit = z.object({
  id: z.number().int(),
  serialNumber: z.string(),
  status: serialItemStatus,
  product: z.object({ id: z.string(), sku: z.string(), title: z.string() }),
  invoice: z
    .object({
      id: z.number().int(),
      invoiceNumber: z.string().nullable(),
      customer: z.object({ id: z.string(), code: z.string(), name: z.string() }),
    })
    .nullable()
    .describe("The invoice it was sold on; null when it hasn't been sold"),
  warrantyEndsAt: dateOnly.nullable().describe("Its invoice line's warranty end; null when not sold or without warranty"),
})

export const repairReceivedNoteItem = z.object({
  id: z.number().int(),
  lineNo: z.number().int(),
  productId: z.string().nullable().describe("The GP model, when it is one"),
  product: z.object({ sku: z.string(), title: z.string() }).nullable(),
  model: z.string(),
  category: z.string().nullable(),
  serialNumber: z.string().nullable(),
  serialItemId: z.number().int().nullable().describe("Set when the serial is a unit the system knows"),
  serialItem: serialUnit.nullable(),
  accessoriesReceived: z.string().nullable(),
})

// A list row: the note with its items' model and serial.
export const repairReceivedNoteSummary = z.object({
  id: z.number().int(),
  repairReceivedNoteNumber: z.string().describe("RN26DEC01000001"),
  isNonGp: z.boolean().describe("Bought elsewhere: the customer is typed, not picked"),
  customerId: z.string().nullable(),
  customer: z.object({ id: z.string(), code: z.string(), name: z.string() }).nullable(),
  customerName: z.string().nullable().describe("Non-GP: typed"),
  customerPhone: z.string().nullable(),
  customerAddress: z.string().nullable(),
  customerEmail: z.string().nullable(),
  requesterName: z.string().nullable().describe("GP item brought in by someone who isn't the customer: their name"),
  requesterPhone: z.string().nullable(),
  requesterAddress: z.string().nullable(),
  requesterNote: z.string().nullable(),
  receivedAt: z.date(),
  oldInvoiceId: z.number().int().nullable().describe("The invoice the item was sold on"),
  oldInvoiceNumber: z.string().nullable().describe("Its number; old-system text without a link on imported notes"),
  receivedById: z.string(),
  receivedBy: person.describe("The technician who took it in"),
  initialObservations: z.string().nullable(),
  status: repairReceivedNoteStatus,
  items: z.array(z.object({ model: z.string(), serialNumber: z.string().nullable() })),
  confirmedBy: z.string().nullable(),
  confirmedAt: z.date().nullable(),
  cancelReason: z.string().nullable(),
  cancelledBy: z.string().nullable(),
  cancelledAt: z.date().nullable(),
  branchId: z.number().int().describe("The branch of the user who made it; GET /branches has its name"),
  createdBy: z.string().nullable(),
  creator: person.nullable(),
  createdAt: z.date(),
  modifiedBy: z.string().nullable(),
  modifiedAt: z.date().nullable(),
  isDeleted: z.boolean(),
})

export const repairReceivedNote = repairReceivedNoteSummary.extend({
  customer: z
    .object({
      id: z.string(),
      code: z.string(),
      name: z.string(),
      phones: z.array(z.string()),
      email: z.string().nullable(),
      houseNumber: z.string().nullable(),
      street: z.string().nullable(),
      city: z.string().nullable(),
      district: z.string().nullable(),
    })
    .nullable()
    .describe("GP item: the customer, with what the printed note shows"),
  items: z.array(repairReceivedNoteItem),
  confirmer: person.nullable(),
  canceller: person.nullable(),
  repair: z
    .object({ id: z.number().int(), repairNumber: z.string(), status: z.enum(["inProgress", "completed", "issued", "cancelled"]) })
    .nullable()
    .describe("Its repair, once made (at most one, ever)"),
  events: z.array(repairJobEvent).describe("The job's history, oldest first"),
})

export const repairReceivedNotePage = pageResult(repairReceivedNoteSummary)

export const repairReceivedNoteSummaryList = z.array(repairReceivedNoteSummary)

export const repairReceivedNoteIdsQuery = z.object({
  ids: z
    .string()
    .regex(/^[1-9]\d*(,[1-9]\d*)*$/, "Comma-separated repair received note ids")
    .transform((list) => [...new Set(list.split(",").map(Number))])
    .pipe(z.array(z.number().int().max(2147483647)).max(100))
    .describe("Comma-separated repair received note ids, at most 100"),
})

export const listRepairReceivedNotesQuery = pageQuery
  .extend({
    limit: documentListLimit,
    q: searchText
      .optional()
      .describe("Every word (3+ characters) must match part of the note number, the customer's code or name, the name or phone of who brought it in, or an item's model or serial"),
    since: dateOnly
      .optional()
      .describe("Created on or after this day (UTC), plus every older one still open (received, confirmed for repair): a list's usual window"),
    status: repairReceivedNoteStatus.optional(),
  })
  .refine(...onlySearchesAbove100)

export const serialLookupQuery = z.object({ serialNumber: serialNumberText.describe("A unit's serial, or one of its accessories'") })

export const repairReceivedNoteItemInput = z
  .object({
    productId: productId.nullable().default(null).describe("The GP model; its title and category are copied into model and category"),
    model: text(200).nullable().default(null).describe("Typed when the item isn't a GP model; ignored when productId is set"),
    category: text(100).nullable().default(null).describe("Typed when the item isn't a GP model; ignored when productId is set"),
    serialNumber: serialNumberText
      .nullable()
      .default(null)
      .describe("A unit the system knows is linked (and sets the product); any other is kept as typed"),
    accessoriesReceived: text(1000).nullable().default(null),
  })
  // A serial alone is enough when the system knows it (the service checks that): its unit gives the product.
  .refine((item) => item.productId !== null || item.model !== null || item.serialNumber !== null, {
    message: "Pick the product or type the model",
    path: ["model"],
  })

const repairReceivedNoteFields = z.object({
  isNonGp: z.boolean().describe("Bought elsewhere: type the customer instead of picking one"),
  customerId: customerId.nullable().describe("GP item: the customer"),
  customerName: text(200).nullable().describe("Non-GP item: required"),
  customerPhone: text(50).nullable().describe("Non-GP item: required"),
  customerAddress: text(500).nullable(),
  customerEmail: z.string().trim().toLowerCase().pipe(z.email()).nullable(),
  requesterName: text(200).nullable().describe("GP item brought in by someone who isn't the customer: required when any requester field is set"),
  requesterPhone: text(50).nullable(),
  requesterAddress: text(500).nullable(),
  requesterNote: text(1000).nullable().describe("e.g. how they are related to the customer, the ID they showed"),
  receivedAt: dateTime.describe("When the item came in; not in the future"),
  oldInvoiceId: referenceLink("Id of the finalized invoice the item was sold on; GP items only"),
  receivedById: userId.describe("The technician who took it in: one of GET /repair-received-notes/technicians"),
  initialObservations: text(5000).nullable(),
  items: z
    .array(repairReceivedNoteItemInput)
    .min(1, "Add the item received")
    .max(50)
    .refine((items) => {
      const serials = items.flatMap((item) => (item.serialNumber === null ? [] : [item.serialNumber.toUpperCase()]))
      return new Set(serials).size === serials.length
    }, "Each serial number once")
    .describe("In display order. On update, replaces every item"),
})

/** Adds the customer and requester rules' problems (repair-received-notes.rules.ts) as issues on their fields. */
function checkCustomer(fields: CustomerFields & RequesterFields, ctx: z.RefinementCtx) {
  for (const [path, message] of Object.entries({ ...customerProblems(fields), ...requesterProblems(fields) })) {
    ctx.addIssue({ code: "custom", message, path: [path] })
  }
}

export const createRepairReceivedNoteBody = repairReceivedNoteFields
  .extend({
    isNonGp: repairReceivedNoteFields.shape.isNonGp.default(false),
    customerId: repairReceivedNoteFields.shape.customerId.default(null),
    customerName: repairReceivedNoteFields.shape.customerName.default(null),
    customerPhone: repairReceivedNoteFields.shape.customerPhone.default(null),
    customerAddress: repairReceivedNoteFields.shape.customerAddress.default(null),
    customerEmail: repairReceivedNoteFields.shape.customerEmail.default(null),
    requesterName: repairReceivedNoteFields.shape.requesterName.default(null),
    requesterPhone: repairReceivedNoteFields.shape.requesterPhone.default(null),
    requesterAddress: repairReceivedNoteFields.shape.requesterAddress.default(null),
    requesterNote: repairReceivedNoteFields.shape.requesterNote.default(null),
    receivedAt: repairReceivedNoteFields.shape.receivedAt.optional().describe("When the item came in; now when left out"),
    oldInvoiceId: repairReceivedNoteFields.shape.oldInvoiceId.default(null),
    initialObservations: repairReceivedNoteFields.shape.initialObservations.default(null),
  })
  .superRefine(checkCustomer)

// Received only. From the fields without defaults (see the pitfall in AGENTS.md); the customer rules are checked by the
// service against the saved note.
export const updateRepairReceivedNoteBody = repairReceivedNoteFields.partial()

export const cancelRepairReceivedNoteBody = z.object({ reason: text(500).describe("Why it is cancelled") })

export const reopenRepairReceivedNoteBody = z.object({ reason: text(500).describe("Why it is reopened") })

export type ListRepairReceivedNotesQuery = z.infer<typeof listRepairReceivedNotesQuery>
export type RepairReceivedNoteItemInput = z.infer<typeof repairReceivedNoteItemInput>
export type CreateRepairReceivedNoteBody = z.infer<typeof createRepairReceivedNoteBody>
export type UpdateRepairReceivedNoteBody = z.infer<typeof updateRepairReceivedNoteBody>
