import { z } from "zod"
import { dateOnly } from "#http/fields.js"
import { documentListLimit, onlySearchesAbove100, pageQuery, pageResult, searchText } from "#http/pagination.js"
import { invoiceType } from "#modules/sales/quotations/quotations.schema.js"
import { pickedWarehouseId } from "#modules/warehouse/warehouses/warehouses.schema.js"

const userId = z.string().regex(/^USER\d{5,}$/, "Must be a user id like USER00001")
// Integer ids: anything above 2^31 − 1 can't exist (and would fail in Prisma, not 404).
const intId = z.coerce.number().int().positive().max(2147483647)

export const deliveryNoteIdParams = z.object({ id: intId })

export const deliveryNoteStatus = z
  .enum(["draft", "issued", "delivered", "cancelled"])
  .describe(
    "draft (made on invoice finalize) → issued (verifier and issuer added) → delivered (confirmed). Only a draft can be " +
      "cancelled (the invoice keeps its stock committed and may get a new note); an issued or delivered one never",
  )

const party = z.object({ id: z.string(), name: z.string() })

const invoiceRef = z.object({
  id: z.number().int(),
  invoiceNumber: z.string().nullable(),
  type: invoiceType,
  warrantyClaimId: z
    .number()
    .int()
    .nullable()
    .describe("A warranty claim's invoice (GET /warranty-invoices/:id, not /invoices/:id); null for any other"),
  deliveryLocation: z.string().nullable(),
  finalizedAt: z.date().nullable(),
  customer: party.extend({ code: z.string() }),
})

// A list row.
export const deliveryNoteSummary = z.object({
  id: z.number().int(),
  deliveryNoteNumber: z.string().describe("GPDN-1, GPDN-2, …"),
  invoiceId: z.number().int(),
  invoice: invoiceRef,
  status: deliveryNoteStatus,
  itemVerifierId: z.string().nullable(),
  itemVerifier: party.nullable(),
  itemIssuerId: z.string().nullable(),
  itemIssuer: party.nullable(),
  warehouseId: z
    .number()
    .int()
    .nullable()
    .describe("Where the goods leave from: picked by the verifier, changeable until issued (GET /warehouses has its name)"),
  issuedAt: z.date().nullable(),
  isImported: z.boolean().describe("Imported from the old system; an issued one may have no verifier or issuer user"),
  oldItemVerifierName: z.string().nullable().describe("Imported notes: the verifier's name in the old system"),
  oldItemIssuerName: z.string().nullable().describe("Imported notes: the issuer's name in the old system"),
  dispatchDate: dateOnly.nullable().describe("Set while issued (POST /delivery-notes/:id/dispatch)"),
  deliveryMethod: z.string().nullable().describe("Free text, as in the old system; set with the dispatch date"),
  deliveredAt: z.date().nullable().describe("When it was confirmed delivered"),
  deliveredById: z.string().nullable(),
  deliveredBy: party.nullable(),
  cancelReason: z.string().nullable().describe("Why the draft was cancelled; null on notes cancelled with their invoice before these rules"),
  cancelledBy: z.string().nullable(),
  cancelledAt: z.date().nullable(),
  branchId: z.number().int().describe("The branch of the user who finalized its invoice; GET /branches has its name"),
  createdBy: z.string().nullable(),
  createdAt: z.date(),
  modifiedBy: z.string().nullable(),
  modifiedAt: z.date().nullable(),
  isDeleted: z.boolean(),
})

// The detail also has what goes on the printed note: the customer's contact details and the invoice's products.
export const deliveryNote = deliveryNoteSummary.extend({
  invoice: invoiceRef.extend({
    customer: party.extend({
      code: z.string(),
      email: z.string().nullable(),
      phones: z.array(z.string()),
      houseNumber: z.string().nullable(),
      street: z.string().nullable(),
      city: z.string().nullable(),
      district: z.string().nullable(),
      country: z.string(),
    }),
    items: z.array(
      z.object({
        lineNo: z.number().int(),
        productId: z.string(),
        description: z.string(),
        quantity: z.number().int(),
        warrantyMonths: z.number().int(),
        warrantyEndsAt: dateOnly.nullable().describe("Set when the invoice was finalized (warranty starts on the invoice)"),
        product: z.object({ sku: z.string(), title: z.string(), imageUrl: z.string().nullable() }),
      }),
    ),
    serialPicks: z
      .array(
        z.object({
          productId: z.string(),
          serialItem: z.object({
            id: z.number().int(),
            serialNumber: z.string(),
            palletNumber: z.string().nullable(),
            warehouseId: z.number().int().nullable().describe("Where it was last received or scanned; null once issued"),
            accessories: z.array(z.object({ serialNumber: z.string(), accessory: z.object({ name: z.string() }) })),
          }),
        }),
      )
      .describe("The units scanned on the invoice (every unit of its serial-tracked lines, any of the others)"),
  }),
  creator: party.nullable(),
  canceller: party.nullable(),
})

export const deliveryNotePage = pageResult(deliveryNoteSummary)

export const deliveryNoteIdsQuery = z.object({
  ids: z
    .string()
    .regex(/^[1-9]\d*(,[1-9]\d*)*$/, "Comma-separated delivery note ids")
    .transform((text) => [...new Set(text.split(",").map(Number))])
    .pipe(z.array(z.number().int().max(2147483647)).max(100))
    .describe("Comma-separated delivery note ids, at most 100"),
})

export const deliveryNoteSummaryList = z.array(deliveryNoteSummary)

export const listDeliveryNotesQuery = pageQuery.extend({
  limit: documentListLimit,
  q: searchText
    .optional()
    .describe("Every word (3+ characters) must match part of the delivery note or invoice number or the customer's code or name"),
  since: dateOnly.optional().describe("Created on or after this day (UTC), plus every older one still open (drafts): a list's usual window"),
  status: deliveryNoteStatus.optional(),
  invoiceId: intId.optional(),
}).refine(...onlySearchesAbove100)

export const setItemVerifierBody = z.object({
  userId: userId.describe("One of GET /delivery-notes/item-verifiers"),
  warehouseId: pickedWarehouseId.describe("Where the goods leave from; it must hold them as free stock"),
})

export const setItemIssuerBody = z.object({
  userId: userId.describe("One of GET /delivery-notes/item-issuers; not the item verifier where the note's warehouse requires it (separateVerifierAndIssuer)"),
})

// Both are sent each time (the dialog shows the current ones); a cleared method is null.
export const setDispatchBody = z.object({
  dispatchDate: dateOnly.describe("The day the goods were (or will be) sent; within a year of today"),
  deliveryMethod: z
    .string()
    .trim()
    .max(200)
    .transform((text) => text || null)
    .nullable()
    .describe("How the goods go, in words (e.g. Company lorry, Courier: Domex); empty or null for none"),
})

export const cancelDeliveryNoteBody = z.object({ reason: z.string().trim().min(1, "Give a reason").max(500) })

export type ListDeliveryNotesQuery = z.infer<typeof listDeliveryNotesQuery>
export type SetItemVerifierBody = z.infer<typeof setItemVerifierBody>
export type SetDispatchBody = z.infer<typeof setDispatchBody>
