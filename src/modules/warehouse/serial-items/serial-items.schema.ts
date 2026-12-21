import { z } from "zod"
import { pageQuery, pageResult } from "#http/pagination.js"
import { accessoryId } from "#modules/master-data/accessories/accessories.schema.js"

// Serial numbers are stored exactly as the product carries them (digits, letters in either case, "-"), trimmed, and
// are unique across all units ignoring case (docs/plans/serial-numbers.md).
export const serialNumberText = z.string().trim().min(1).max(100)

export const serialItemStatus = z.enum(["inStock", "sold", "usedForRepair", "removed", "inTransit", "replaced"])

export const serialItemIdParams = z.object({ id: z.coerce.number().int().positive() })

/** A new unit, as scanned: its serial, optional pallet, and the serials of the accessories that came with it. */
export const unitInput = z.object({
  serialNumber: serialNumberText,
  palletNumber: serialNumberText.nullable().default(null),
  accessories: z.array(z.object({ accessoryId, serialNumber: serialNumberText })).max(20).default([]),
})

const person = z.object({ id: z.string(), name: z.string() })

export const serialItemSummary = z.object({
  id: z.number().int(),
  serialNumber: z.string(),
  palletNumber: z.string().nullable(),
  status: serialItemStatus,
  warehouseId: z.number().int().nullable().describe("Where it was last received or scanned, while it is with the company (in stock, or sold and not yet issued)"),
  productId: z.string(),
  product: z.object({ id: z.string(), sku: z.string(), title: z.string() }),
  invoiceId: z.number().int().nullable(),
  invoice: z.object({ id: z.number().int(), invoiceNumber: z.string().nullable() }).nullable().describe("The invoice it is sold on"),
  accessories: z.array(z.object({ serialNumber: z.string(), accessory: z.object({ id: z.string(), name: z.string() }) })),
  pickedOn: z
    .object({ id: z.number().int(), draftNumber: z.string() })
    .nullable()
    .describe("The draft invoice it is scanned on: kept for it, so it can't be removed or picked elsewhere"),
  createdAt: z.date(),
})

export const serialItemPage = pageResult(serialItemSummary)

export const serialItem = serialItemSummary.extend({
  goodsReceivedNoteDeliveryId: z.number().int().nullable(),
  invoice: z
    .object({
      id: z.number().int(),
      invoiceNumber: z.string().nullable(),
      finalizedAt: z.date().nullable(),
      customer: z.object({ id: z.string(), code: z.string(), name: z.string() }),
    })
    .nullable(),
  movements: z.array(
    z.object({
      id: z.number().int(),
      fromStatus: serialItemStatus.nullable(),
      toStatus: serialItemStatus,
      goodsReceivedNoteDeliveryId: z.number().int().nullable(),
      invoice: z.object({ id: z.number().int(), invoiceNumber: z.string().nullable() }).nullable(),
      remarks: z.string().nullable(),
      creator: person.nullable(),
      createdAt: z.date(),
    }),
  ),
  creator: person.nullable(),
  modifiedAt: z.date().nullable(),
})

export const listSerialItemsQuery = pageQuery.extend({
  search: z.string().trim().min(1).optional().describe("Part of a serial, an accessory serial or a pallet number"),
  productId: z.string().optional(),
  status: serialItemStatus.optional(),
  warehouseId: z.coerce.number().int().positive().optional().describe("Only the units in this warehouse"),
})

export const checkSerialNumbersBody = z.object({ serialNumbers: z.array(serialNumberText).min(1).max(500) })

export const serialNumberCheck = z.array(
  z.object({
    serialNumber: z.string(),
    result: z.enum(["new", "repeated", "exists"]).describe("repeated = earlier in this list; exists = already a unit or an accessory serial"),
    existing: z.object({ serialItemId: z.number().int(), sku: z.string() }).nullable(),
  }),
)

export const updateSerialItemBody = z
  .object({
    serialNumber: serialNumberText,
    palletNumber: serialNumberText.nullable(),
    accessories: unitInput.shape.accessories.unwrap().describe("The whole list; replaces the saved one"),
  })
  .partial()

export const stockCheck = z.array(
  z.object({
    productId: z.string(),
    sku: z.string(),
    title: z.string(),
    stock: z.number().int().describe("On hand in every warehouse, plus in transit"),
    committed: z.number().int().describe("Committed to finalized invoices and repairs"),
    unitsInStock: z.number().int().describe("Units in stock that no repair holds (a unit on a draft invoice counts)"),
    withoutSerial: z
      .number()
      .int()
      .describe("stock − committed − unitsInStock: what can still go without a serial number (below 0 = data from before the rule)"),
  }),
)

export const stockCheckQuery = z.object({ productId: z.string().optional().describe("One product's figures, whatever its tracking") })

export type UnitInput = z.infer<typeof unitInput>
export type ListSerialItemsQuery = z.infer<typeof listSerialItemsQuery>
export type UpdateSerialItemBody = z.infer<typeof updateSerialItemBody>
