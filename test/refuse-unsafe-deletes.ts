import { vi } from "vitest"

// Integration tests run against a real database. A cleanup whose setup failed filters on an undefined id, and Prisma
// drops an undefined filter, so `deleteMany({ where: { invoice: { customerId } } })` would delete every row. This
// refuses, in every test, a delete or bulk update with an empty filter or an undefined value anywhere in it.
// An empty filter is refused only as the whole filter: inside, `{ children: { none: {} } }` means "has no children".
export function unsafeWhere(where: unknown): boolean {
  return where === undefined || (typeof where === "object" && where !== null && Object.keys(where).length === 0) || holdsUndefined(where)
}

function holdsUndefined(value: unknown): boolean {
  if (value === undefined) return true
  if (value === null || typeof value !== "object" || value instanceof Date) return false
  return Object.values(value).some(holdsUndefined)
}

vi.mock("#core/db.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("#core/db.js")>()
  const guard = ({ model, operation, args, query }: { model: string; operation: string; args: { where?: unknown }; query: (args: never) => Promise<unknown> }) => {
    if (unsafeWhere(args.where)) throw new Error(`Refused ${model}.${operation} with an empty or undefined filter: ${JSON.stringify(args.where)}`)
    return query(args as never)
  }
  const db = original.db.$extends({
    query: { $allModels: { deleteMany: guard, updateMany: guard, delete: guard } },
  }) as unknown as typeof original.db
  return { ...original, db }
})
