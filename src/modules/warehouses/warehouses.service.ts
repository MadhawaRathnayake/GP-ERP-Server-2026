import type { Prisma } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { BadRequestError, ConflictError, NotFoundError } from "#http/errors.js"
import type { Actor } from "#security/auth.plugin.js"
import type { CreateWarehouseBody, ListWarehousesQuery, UpdateWarehouseBody } from "./warehouses.schema.js"

export function listWarehouses({ includeDeleted }: ListWarehousesQuery) {
  return db.warehouse.findMany({ where: includeDeleted ? {} : { isDeleted: false }, orderBy: { id: "asc" } })
}

export async function getWarehouse(id: number) {
  const warehouse = await db.warehouse.findUnique({ where: { id } })
  if (!warehouse) throw new NotFoundError("Warehouse", String(id))
  return warehouse
}

export async function createWarehouse({ name, separateVerifierAndIssuer }: CreateWarehouseBody, actor: Actor) {
  await assertNameFree(name)
  return db.warehouse.create({ data: { name, separateVerifierAndIssuer, createdBy: actor.id } })
}

// Unknown id → Prisma P2025 → 404 (platform/http/error-handler.plugin.ts).
export async function updateWarehouse(id: number, data: UpdateWarehouseBody, actor: Actor) {
  if (data.name !== undefined) await assertNameFree(data.name, id)
  return db.$transaction(async (tx) => {
    if (data.isDeleted) {
      // FOR UPDATE waits for any goods moving in or out right now (pickedWarehouse holds a KEY SHARE lock meanwhile).
      await tx.$executeRaw`SELECT 1 FROM "Warehouse" WHERE id = ${id} FOR UPDATE`
      await assertEmpty(tx, id)
    }
    return tx.warehouse.update({ where: { id }, data: { ...data, modifiedBy: actor.id, modifiedAt: new Date() } })
  })
}

/** Warehouses are never deleted: one is deactivated. `PATCH { isDeleted: false }` restores it. */
export async function deleteWarehouse(id: number, actor: Actor) {
  await updateWarehouse(id, { isDeleted: true }, actor)
}

/**
 * The warehouse a worker picked for goods they handle (a GRN delivery, scanned units, a delivery note, an adjustment),
 * in the caller's transaction: 400 when it doesn't exist or is deleted. Locked (KEY SHARE, so renaming isn't held up)
 * until the transaction ends, so it can't be deleted while goods move in or out of it.
 */
export async function pickedWarehouse(tx: Prisma.TransactionClient, id: number) {
  const [warehouse] = await tx.$queryRaw<{ id: number; name: string; isDeleted: boolean }[]>`
    SELECT id, name, "isDeleted" FROM "Warehouse" WHERE id = ${id} FOR KEY SHARE`
  if (!warehouse || warehouse.isDeleted) throw new BadRequestError(`Warehouse ${id} doesn't exist or is deleted`)
  return { id: warehouse.id, name: warehouse.name }
}

/**
 * A warehouse that holds stock can't be deleted: it would be in a place nobody can pick. Nor one an open stock transfer
 * goes from or to: its goods must arrive. Units don't count: their warehouse is only where they were last seen
 * (docs/plans/serial-numbers.md §C).
 */
async function assertEmpty(tx: Prisma.TransactionClient, id: number) {
  const [stock, transfers] = await Promise.all([
    tx.stockLevel.count({ where: { warehouseId: id, onHand: { gt: 0 } } }),
    tx.stockTransfer.count({
      where: { OR: [{ fromWarehouseId: id }, { toWarehouseId: id }], status: { in: ["pending", "approved", "inTransit"] }, isDeleted: false },
    }),
  ])
  if (stock > 0) throw new ConflictError("This warehouse holds stock, so it can't be deleted. Move or adjust its stock first")
  if (transfers > 0) throw new ConflictError("An open stock transfer goes from or to this warehouse, so it can't be deleted. Finish or cancel it first")
}

/** Names are unique whatever their case, so "main" can't sit next to "Main". */
async function assertNameFree(name: string, exceptId?: number) {
  const other = await db.warehouse.findFirst({
    where: { name: { equals: name, mode: "insensitive" }, ...(exceptId !== undefined && { id: { not: exceptId } }) },
    select: { isDeleted: true },
  })
  if (other) throw new ConflictError(`A warehouse named "${name}" already exists${other.isDeleted ? " (deleted; restore it instead)" : ""}`)
}
