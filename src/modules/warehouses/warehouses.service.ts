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
// Step 5b of docs/plans/warehouses.md adds the rule that a warehouse holding stock can't be deleted; until then no
// warehouse holds any.
export async function updateWarehouse(id: number, data: UpdateWarehouseBody, actor: Actor) {
  if (data.name !== undefined) await assertNameFree(data.name, id)
  return db.warehouse.update({ where: { id }, data: { ...data, modifiedBy: actor.id, modifiedAt: new Date() } })
}

/** Warehouses are never deleted: one is deactivated. `PATCH { isDeleted: false }` restores it. */
export async function deleteWarehouse(id: number, actor: Actor) {
  await updateWarehouse(id, { isDeleted: true }, actor)
}

/** Names are unique whatever their case, so "main" can't sit next to "Main". */
async function assertNameFree(name: string, exceptId?: number) {
  const other = await db.warehouse.findFirst({
    where: { name: { equals: name, mode: "insensitive" }, ...(exceptId !== undefined && { id: { not: exceptId } }) },
    select: { isDeleted: true },
  })
  if (other) throw new ConflictError(`A warehouse named "${name}" already exists${other.isDeleted ? " (deleted; restore it instead)" : ""}`)
}
