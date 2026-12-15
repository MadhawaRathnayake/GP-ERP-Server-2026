import { z } from "zod"
import { money } from "#http/fields.js"
import { pageQuery, pageResult } from "#http/pagination.js"
import { invoiceStatus } from "#modules/invoices/invoices.schema.js"
import { dateOnly, documentListLimit, onlySearchesAbove100, searchText } from "#modules/quotations/quotations.schema.js"
import { repairJobEvent, repairReceivedNoteStatus } from "#modules/repair-received-notes/repair-received-notes.schema.js"
import { serialNumberText } from "#modules/serial-items/serial-items.schema.js"
import { pickedWarehouseId } from "#modules/warehouses/warehouses.schema.js"

const productId = z.string().regex(/^PROD\d{6,}$/, "Must be a product id like PROD000001")
const userId = z.string().regex(/^USER\d{5,}$/, "Must be a user id like USER00001")
// Integer ids: anything above 2^31 − 1 can't exist (and would fail in Prisma, not 404).
const intId = z.coerce.number().int().positive().max(2147483647)
const text = (max: number) => z.string().trim().min(1).max(max)

// Money as the database stores it (Decimal(14, 2)): more decimals would be rounded on save, changing the amount typed.
const amount = money.refine((value) => value.gte(0), "Must be 0 or more").refine((value) => value.decimalPlaces() <= 2, "At most 2 decimals")

export const repairIdParams = z.object({ id: intId })

export const repairSerialParams = z.object({ id: intId, serialItemId: intId })

export const repairStatus = z
  .enum(["inProgress", "completed", "issued", "cancelled"])
  .describe(
    "inProgress → completed (Complete) → inProgress (Reopen); completed → issued when its repair invoice is finalized, " +
      "back when that is cancelled; cancelled with its job (POST /repair-received-notes/:id/cancel)",
  )

const person = z.object({ id: z.string(), name: z.string() })

// What a list row shows of the repair received note: the job's head.
const noteSummary = z.object({
  id: z.number().int(),
  repairReceivedNoteNumber: z.string(),
  status: repairReceivedNoteStatus,
  isNonGp: z.boolean(),
  customer: z.object({ id: z.string(), code: z.string(), name: z.string() }).nullable().describe("GP item"),
  customerName: z.string().nullable().describe("Non-GP item: typed"),
  items: z.array(z.object({ model: z.string(), serialNumber: z.string().nullable() })),
})

// A list row.
export const repairSummary = z.object({
  id: z.number().int(),
  repairNumber: z.string().describe("RP26DEC01000001"),
  repairReceivedNoteId: z.number().int(),
  repairReceivedNote: noteSummary,
  reportDate: dateOnly,
  technicianId: z.string(),
  technician: person,
  errorDescription: z.string().nullable(),
  repairTypes: z.array(z.string()),
  serviceCharge: money.nullable().describe("Without VAT; required to complete"),
  status: repairStatus,
  completedBy: z.string().nullable(),
  completedAt: z.date().nullable(),
  branchId: z.number().int().describe("The branch of the user who made it; GET /branches has its name"),
  createdBy: z.string().nullable(),
  creator: person.nullable(),
  createdAt: z.date(),
  modifiedBy: z.string().nullable(),
  modifiedAt: z.date().nullable(),
  isDeleted: z.boolean(),
})

export const repairPart = z.object({
  id: z.number().int(),
  lineNo: z.number().int(),
  productId: z.string(),
  product: z.object({ sku: z.string(), title: z.string() }),
  warehouseId: z.number().int(),
  warehouse: z.object({ name: z.string() }),
  quantity: z.number().int(),
  trackingType: z
    .enum(["quantity", "serial"])
    .describe("The product's when the part was first added: serial needs a unit scanned for each before Complete, quantity may have some"),
  units: z.array(z.object({ serialItemId: z.number().int(), serialNumber: z.string() })).describe("The units scanned for it"),
})

export const repair = repairSummary.extend({
  repairReceivedNote: noteSummary.extend({
    receivedAt: z.date(),
    oldInvoiceId: z.number().int().nullable(),
    oldInvoiceNumber: z.string().nullable(),
    customerPhone: z.string().nullable(),
    requesterName: z.string().nullable().describe("GP item brought in by someone who isn't the customer"),
    initialObservations: z.string().nullable(),
    cancelReason: z.string().nullable().describe("Why the job is cancelled, while it is"),
  }),
  parts: z.array(repairPart),
  completer: person.nullable(),
  invoices: z
    .array(z.object({ id: z.number().int(), draftNumber: z.string(), invoiceNumber: z.string().nullable(), status: invoiceStatus, grandTotal: money }))
    .describe("Its repair invoices (GET /repair-invoices/:id), newest first; at most one isn't cancelled"),
  events: z.array(repairJobEvent).describe("The whole job's history, oldest first"),
})

export const repairPage = pageResult(repairSummary)

export const repairSummaryList = z.array(repairSummary)

export const repairIdsQuery = z.object({
  ids: z
    .string()
    .regex(/^[1-9]\d*(,[1-9]\d*)*$/, "Comma-separated repair ids")
    .transform((list) => [...new Set(list.split(",").map(Number))])
    .pipe(z.array(z.number().int().max(2147483647)).max(100))
    .describe("Comma-separated repair ids, at most 100"),
})

export const listRepairsQuery = pageQuery
  .extend({
    limit: documentListLimit,
    q: searchText
      .optional()
      .describe("Every word (3+ characters) must match part of the repair or note number, the customer's code or name, or an item's model or serial"),
    since: dateOnly.optional().describe("Created on or after this day (UTC), plus every older one still open (in progress, completed): a list's usual window"),
    status: repairStatus.optional(),
  })
  .refine(...onlySearchesAbove100)

export const repairPartInput = z.object({
  productId,
  warehouseId: pickedWarehouseId.describe("The warehouse the part comes from (usually Replacement)"),
  quantity: z.number().int().min(1).max(10000),
})

const repairFields = z.object({
  reportDate: dateOnly.describe("The day of the repair report"),
  technicianId: userId.describe("The technician doing it: one of GET /repairs/technicians"),
  errorDescription: text(5000).nullable().describe("What was wrong"),
  repairTypes: z
    .array(text(100))
    .max(30)
    .refine((types) => new Set(types.map((type) => type.toLowerCase())).size === types.length, "Each type of repair once")
    .describe("What was done, in words (the old types of repair)"),
  serviceCharge: amount.nullable().describe("Without VAT; required to complete"),
  parts: z
    .array(repairPartInput)
    .max(100)
    .refine((parts) => new Set(parts.map((part) => part.productId)).size === parts.length, "Each product once")
    .describe("Spare parts, in display order. On update, replaces every part: added or increased ones are held, the rest given back"),
})

export const createRepairBody = repairFields.extend({
  repairReceivedNoteId: intId.describe("A repair received note confirmed for repair"),
  reportDate: repairFields.shape.reportDate.optional().describe("Today when left out"),
  errorDescription: repairFields.shape.errorDescription.default(null),
  repairTypes: repairFields.shape.repairTypes.default([]),
  serviceCharge: repairFields.shape.serviceCharge.default(null),
  parts: repairFields.shape.parts.default([]),
})

// In progress only. From the fields without defaults (see the pitfall in AGENTS.md).
export const updateRepairBody = repairFields.partial()

export const scanRepairSerialBody = z.object({
  code: serialNumberText.describe("A unit's serial, or one of its accessories'"),
  newSerialProductId: z
    .string()
    .optional()
    .describe("Registers `code` as a new serial of this part's product (the technician scanned it twice); only when no unit has it"),
})

export const scannedRepairUnit = z.object({
  serialItemId: z.number().int(),
  serialNumber: z.string(),
  sku: z.string(),
  isNew: z.boolean().describe("The serial was registered by this scan"),
})

export const reopenRepairBody = z.object({ reason: text(500).describe("Why it is reopened") })

export type ListRepairsQuery = z.infer<typeof listRepairsQuery>
export type CreateRepairBody = z.infer<typeof createRepairBody>
export type UpdateRepairBody = z.infer<typeof updateRepairBody>
export type ScanRepairSerialBody = z.infer<typeof scanRepairSerialBody>
