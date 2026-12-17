import type { Prisma } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { paginate } from "#http/pagination.js"
import type { ListChangesQuery } from "./product-sync.schema.js"
import { typed } from "./product-sync.row.js"

// What the Product sync screen reads.

/** Pending changes oldest first (the order they are synced in), any other list newest first. */
export function listChanges({ status, sku, ...page }: ListChangesQuery) {
  const where: Prisma.ProductSyncWhereInput = { ...(status && { status }), ...(sku && { sku: { contains: sku, mode: "insensitive" } }) }
  return paginate(
    page,
    async (args) => (await db.productSync.findMany({ where, orderBy: { id: status === "pending" ? "asc" : "desc" }, ...args })).map(typed),
    () => db.productSync.count({ where }),
  )
}

/** Pending changes, and how many of them a warning blocks. */
export async function syncSummary() {
  const [pending, blocked] = await Promise.all([
    db.productSync.count({ where: { status: "pending" } }),
    db.$queryRaw<{ count: number }[]>`SELECT COUNT(*)::int AS count FROM "ProductSync" WHERE status = 'pending' AND warnings @> '[{"blocking": true}]'`,
  ])
  return { pending, blocked: blocked[0]?.count ?? 0 }
}
