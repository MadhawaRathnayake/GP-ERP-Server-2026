import { db } from "#core/db.js"
import { ConflictError, NotFoundError } from "#http/errors.js"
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

export async function createWarehouse({ name }: CreateWarehouseBody, actor: Actor) {
  await assertNameFree(name)
  return db.warehouse.create({ data: { name, createdBy: actor.id } })
}

// Unknown id → Prisma P2025 → 404 (platform/http/error-handler.plugin.ts).
export async function updateWarehouse(id: number, data: UpdateWarehouseBody, actor: Actor) {
  if (data.name !== undefined) await assertNameFree(data.name, id)
  if (data.isDeleted) await assertEmpty(id)
  return db.warehouse.update({ where: { id }, data: { ...data, modifiedBy: actor.id, modifiedAt: new Date() } })
}

/** Warehouses are never deleted: one is deactivated. `PATCH { isDeleted: false }` restores it. */
export async function deleteWarehouse(id: number, actor: Actor) {
  await updateWarehouse(id, { isDeleted: true }, actor)
}

/** A warehouse that holds stock or units can't be deleted: they'd be in a place nobody can pick. */
async function assertEmpty(id: number) {
  const [stock, units] = await Promise.all([
    db.stockLevel.count({ where: { warehouseId: id, onHand: { gt: 0 } } }),
    db.serialItem.count({ where: { warehouseId: id } }),
  ])
  if (stock + units > 0) throw new ConflictError("This warehouse holds stock, so it can't be deleted. Move or adjust its stock first")
}

/** Names are unique whatever their case, so "main" can't sit next to "Main". */
async function assertNameFree(name: string, exceptId?: number) {
  const other = await db.warehouse.findFirst({
    where: { name: { equals: name, mode: "insensitive" }, ...(exceptId !== undefined && { id: { not: exceptId } }) },
    select: { isDeleted: true },
  })
  if (other) throw new ConflictError(`A warehouse named "${name}" already exists${other.isDeleted ? " (deleted; restore it instead)" : ""}`)
}
