import { Prisma } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { NotFoundError } from "#http/errors.js"
import { paginate } from "#http/pagination.js"
import type { Actor } from "#security/auth.plugin.js"
import type { ListSerialItemsQuery, UpdateSerialItemBody } from "./serial-items.schema.js"
import { assertActiveAccessories, assertSerialsFree, usedSerials } from "./serial-items.service.units.js"

// The Serial numbers screen: find units, see one with its history, correct a typo, and the stock check. What documents
// do with units (register, sell, use, remove) is in serial-items.service.units.ts (docs/plans/serial-numbers.md §C).

const summarySelect = {
  id: true,
  serialNumber: true,
  palletNumber: true,
  status: true,
  warehouseId: true,
  productId: true,
  product: { select: { id: true, sku: true, title: true } },
  invoiceId: true,
  invoice: { select: { id: true, invoiceNumber: true } },
  accessories: {
    where: { isDeleted: false },
    select: { serialNumber: true, accessory: { select: { id: true, name: true } } },
    orderBy: { id: "asc" },
  },
  // A live pick on a draft (a finalized invoice's picks stay, but its units are sold); at most one.
  invoicePicks: {
    where: { releasedAt: null, isDeleted: false, invoice: { status: "draft" } },
    select: { invoice: { select: { id: true, draftNumber: true } } },
    take: 1,
  },
  createdAt: true,
} satisfies Prisma.SerialItemSelect

/** A unit read with `invoicePicks`, with the draft it is scanned on as `pickedOn` (serial-items.schema.ts). */
function withPickedOn<T extends { invoicePicks: { invoice: { id: number; draftNumber: string } }[] }>({ invoicePicks, ...unit }: T) {
  return { ...unit, pickedOn: invoicePicks[0]?.invoice ?? null }
}

const person = { select: { id: true, name: true } } as const

const detailSelect = {
  ...summarySelect,
  goodsReceivedNoteDeliveryId: true,
  // The detail's invoice also has its customer.
  invoice: {
    select: { id: true, invoiceNumber: true, finalizedAt: true, customer: { select: { id: true, code: true, name: true } } },
  },
  movements: {
    where: { isDeleted: false },
    select: {
      id: true,
      fromStatus: true,
      toStatus: true,
      goodsReceivedNoteDeliveryId: true,
      invoice: { select: { id: true, invoiceNumber: true } },
      remarks: true,
      creator: person,
      createdAt: true,
    },
    orderBy: { id: "asc" },
  },
  creator: person,
  modifiedAt: true,
} satisfies Prisma.SerialItemSelect

export function listSerialItems({ search, productId, status, warehouseId, ...page }: ListSerialItemsQuery) {
  const contains = search && { contains: search, mode: "insensitive" as const }
  const where: Prisma.SerialItemWhereInput = {
    isDeleted: false,
    ...(productId && { productId }),
    ...(status && { status }),
    ...(warehouseId && { warehouseId }),
    ...(contains && {
      OR: [
        { serialNumber: contains },
        { palletNumber: contains },
        { accessories: { some: { serialNumber: contains, isDeleted: false } } },
      ],
    }),
  }
  return paginate(
    page,
    async (args) => (await db.serialItem.findMany({ where, select: summarySelect, orderBy: { id: "desc" }, ...args })).map(withPickedOn),
    () => db.serialItem.count({ where }),
  )
}

export async function getSerialItem(id: number) {
  const item = await db.serialItem.findFirst({ where: { id, isDeleted: false }, select: detailSelect })
  if (!item) throw new NotFoundError("Serial item", String(id))
  return withPickedOn(item)
}

/** For each serial, in order: new, repeated earlier in the list, or already used (by a unit or an accessory). */
export async function checkSerialNumbers(serialNumbers: string[]) {
  const used = await usedSerials(db, serialNumbers)
  const seen = new Set<string>()
  return serialNumbers.map((serialNumber) => {
    const key = serialNumber.toUpperCase()
    const existing = used.get(key) ?? null
    const result = existing ? "exists" : seen.has(key) ? "repeated" : "new"
    seen.add(key)
    return { serialNumber, result, existing } as const
  })
}

/** Corrects a unit's serial, pallet or accessory serials (a typo), recorded as a movement. */
export async function updateSerialItem(id: number, data: UpdateSerialItemBody, actor: Actor) {
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT 1 FROM "SerialItem" WHERE id = ${id} FOR UPDATE`
    const before = await tx.serialItem.findFirst({
      where: { id, isDeleted: false },
      select: { serialNumber: true, palletNumber: true, status: true, accessories: { where: { isDeleted: false }, select: { id: true, serialNumber: true } } },
    })
    if (!before) throw new NotFoundError("Serial item", String(id))

    const changes: string[] = []
    const now = new Date()
    const newSerials = [
      ...(data.serialNumber !== undefined && data.serialNumber !== before.serialNumber ? [data.serialNumber] : []),
      ...(data.accessories ?? []).map((accessory) => accessory.serialNumber),
    ]
    await assertSerialsFree(tx, newSerials, { serialItemId: id })
    if (data.accessories) await assertActiveAccessories(tx, data.accessories)

    if (data.serialNumber !== undefined && data.serialNumber !== before.serialNumber) {
      changes.push(`Serial corrected: ${before.serialNumber} → ${data.serialNumber}`)
    }
    if (data.palletNumber !== undefined && data.palletNumber !== before.palletNumber) {
      changes.push(`Pallet: ${before.palletNumber ?? "—"} → ${data.palletNumber ?? "—"}`)
    }
    await tx.serialItem.update({
      where: { id },
      data: { serialNumber: data.serialNumber, palletNumber: data.palletNumber, modifiedBy: actor.id, modifiedAt: now },
    })
    if (data.accessories) {
      const old = before.accessories.map((accessory) => accessory.serialNumber).join(", ") || "—"
      const next = data.accessories.map((accessory) => accessory.serialNumber).join(", ") || "—"
      if (old !== next) changes.push(`Accessories: ${old} → ${next}`)
      await tx.serialItemAccessory.updateMany({
        where: { serialItemId: id, isDeleted: false },
        data: { isDeleted: true, modifiedBy: actor.id, modifiedAt: now },
      })
      await tx.serialItemAccessory.createMany({
        data: data.accessories.map((accessory) => ({ serialItemId: id, ...accessory, createdBy: actor.id })),
      })
    }
    if (changes.length > 0) {
      await tx.serialItemMovement.create({
        data: { serialItemId: id, fromStatus: before.status, toStatus: before.status, remarks: changes.join("; "), createdBy: actor.id },
      })
    }
  })
  return getSerialItem(id)
}

/**
 * With `productId`, that product's figures. Without, the serial-tracked products whose stock isn't all units with a
 * serial number: withoutSerial above 0 is normal (that stock gets its serials when sold), below 0 is data from before
 * the rule. withoutSerial is stockWithoutSerial (serial-items.service.units.ts), worked out here in one query for every product.
 */
export async function stockCheck(productId?: string) {
  const which = productId === undefined ? Prisma.sql`p."trackingType" = 'serial'` : Prisma.sql`p.id = ${productId}`
  const rows = await db.$queryRaw<{ productId: string; sku: string; title: string; stock: number; committed: number; unitsInStock: number }[]>`
    SELECT p.id AS "productId", p.sku, p.title,
      (COALESCE(levels."onHand", 0) + p."stockInTransit")::int AS stock,
      p."stockCommitted" AS committed,
      COALESCE(units.count, 0)::int AS "unitsInStock"
    FROM "Product" p
    LEFT JOIN (SELECT "productId", SUM("onHand") AS "onHand" FROM "StockLevel" GROUP BY "productId") levels ON levels."productId" = p.id
    LEFT JOIN (
      SELECT s."productId", COUNT(*) AS count FROM "SerialItem" s
      WHERE s.status = 'inStock' AND NOT s."isDeleted"
        AND NOT EXISTS (SELECT 1 FROM "RepairSerialItem" r WHERE r."serialItemId" = s.id AND r."releasedAt" IS NULL AND NOT r."isDeleted")
      GROUP BY s."productId"
    ) units ON units."productId" = p.id
    WHERE NOT p."isDeleted" AND ${which}`
  return rows
    .map((row) => ({ ...row, withoutSerial: row.stock - row.committed - row.unitsInStock }))
    .filter((row) => productId !== undefined || row.withoutSerial !== 0)
    .toSorted((a, b) => Math.abs(b.withoutSerial) - Math.abs(a.withoutSerial))
}
