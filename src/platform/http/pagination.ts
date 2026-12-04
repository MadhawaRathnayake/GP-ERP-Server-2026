import { z } from "zod"
import { db } from "#core/db.js"

// Query params shared by every list endpoint. Pages are 1-based to match the frontend.
export const pageQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
})

export type PageQuery = z.infer<typeof pageQuery>

/** Response schema for a list endpoint: { data: T[], total } */
export const pageResult = <T extends z.ZodType>(item: T) => z.object({ data: z.array(item), total: z.number().int() })

/**
 * Runs a page query and its count together.
 *   paginate(page, (args) => db.customer.findMany({ where, ...args }), () => db.customer.count({ where }))
 */
export async function paginate<T>(
  { page, limit }: PageQuery,
  findMany: (args: { skip: number; take: number }) => Promise<T[]>,
  count: () => Promise<number>,
): Promise<{ data: T[]; total: number }> {
  const [data, total] = await Promise.all([findMany({ skip: (page - 1) * limit, take: limit }), count()])
  return { data, total }
}

// Sync: a client keeps a whole master-data list (customers, suppliers, products) and asks only for what changed.
//   GET /<list>/sync          every live row (one request, in the list's usual order), and syncedAt
//   GET /<list>/sync?since=…  the rows whose changedAtMs (set by the database on every write) is at or after `since`,
//                             deleted ones included so the client drops them, and a new syncedAt
// changedAtMs and syncedAt are milliseconds from the database's clock, so the device's clock and timezones play no
// part. syncedAt is read before the rows, so nothing written after it is skipped. A row written in a transaction that
// commits later carries an earlier changedAtMs, so `since` reaches back SYNC_OVERLAP_MS: a few rows come twice, none
// is missed.
const SYNC_OVERLAP_MS = 2 * 60_000

export const syncQuery = z.object({
  since: z
    .codec(z.iso.datetime({ offset: true }), z.date(), {
      decode: (text) => new Date(text),
      encode: (date) => date.toISOString(),
    })
    .meta({ type: "string", format: "date-time", example: "2026-12-03T10:15:30.000Z" })
    .optional()
    .describe("The syncedAt of the last sync. Omit for every live row"),
})

export type SyncQuery = z.infer<typeof syncQuery>

/** Response schema for a sync endpoint: { rows: T[], syncedAt } */
export const syncResult = <T extends z.ZodType>(row: T) =>
  z.object({ rows: z.array(row), syncedAt: z.date().describe("Send it as `since` next time") })

/** The rows' filter for a sync, and the database time to send back as syncedAt. */
export async function syncWindow({ since }: SyncQuery) {
  const [clock] = await db.$queryRaw<[{ ms: bigint }]>`SELECT (extract(epoch FROM clock_timestamp()) * 1000)::bigint AS ms`
  const where = since ? { changedAtMs: { gte: BigInt(since.getTime() - SYNC_OVERLAP_MS) } } : { isDeleted: false }
  return { where, syncedAt: new Date(Number(clock.ms)) }
}

/** A Prisma `select` of exactly a zod object's fields, so a query reads only what the response sends. */
export const selectOf = <S extends z.ZodRawShape>(schema: z.ZodObject<S>) =>
  Object.fromEntries(Object.keys(schema.shape).map((key) => [key, true])) as { [K in keyof S]: true }
