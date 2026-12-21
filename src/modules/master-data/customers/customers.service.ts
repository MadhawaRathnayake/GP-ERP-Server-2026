import type { Prisma } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { NotFoundError } from "#http/errors.js"
import { type SyncQuery, paginate, selectOf, syncWindow } from "#http/pagination.js"
import type { Actor } from "#security/auth.plugin.js"
import type { CreateCustomerBody, ListCustomersQuery, UpdateCustomerBody } from "./customers.schema.js"
import { customerRow } from "./customers.schema.js"

// city and district are exact matches, so they use the Customer_city_idx and Customer_district_idx indexes.
export function listCustomers({ q, city, district, includeDeleted, ...page }: ListCustomersQuery) {
  const where: Prisma.CustomerWhereInput = {
    ...(q && {
      OR: [
        { code: { contains: q, mode: "insensitive" } },
        { name: { contains: q, mode: "insensitive" } },
        { email: { contains: q, mode: "insensitive" } },
      ],
    }),
    ...(city && { city }),
    ...(district && { district }),
    ...(!includeDeleted && { isDeleted: false }),
  }
  return paginate(
    page,
    (args) => db.customer.findMany({ where, orderBy: { name: "asc" }, ...args }),
    () => db.customer.count({ where }),
  )
}

/** The list every client keeps: every live row, or the rows changed since its last sync (pagination.ts → Sync). */
export async function syncCustomers(query: SyncQuery) {
  const { where, syncedAt } = await syncWindow(query)
  const rows = await db.customer.findMany({ where, select: selectOf(customerRow), orderBy: { name: "asc" } })
  return { rows, syncedAt }
}

/**
 * Just these customers, e.g. the ones a live `customer` event named. Deleted ones too (`isDeleted`), so a client
 * keeping the list can take them out.
 */
export function listCustomersByIds(ids: string[]) {
  return db.customer.findMany({ where: { id: { in: ids } }, select: selectOf(customerRow), orderBy: { id: "asc" } })
}

export async function getCustomer(id: string) {
  const customer = await db.customer.findUnique({ where: { id } })
  if (!customer) throw new NotFoundError("Customer", id)
  return customer
}

export function createCustomer(data: CreateCustomerBody, actor: Actor) {
  return db.customer.create({ data: { ...data, createdBy: actor.id } })
}

// Unknown id → Prisma P2025 → 404 (platform/http/error-handler.plugin.ts).
export function updateCustomer(id: string, data: UpdateCustomerBody, actor: Actor) {
  return db.customer.update({ where: { id }, data: { ...data, modifiedBy: actor.id, modifiedAt: new Date() } })
}

/** Customers are never deleted: they're deactivated, so their history stays. `PATCH { isDeleted: false }` restores one. */
export async function deleteCustomer(id: string, actor: Actor) {
  await updateCustomer(id, { isDeleted: true }, actor)
}
