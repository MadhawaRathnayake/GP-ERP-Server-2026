import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

// Every table ends with the audit columns, in this order (AGENTS.md → "How things are done here"). Session and
// the link tables (RolePermission, UserDropdownUser, UserDropdownRole) are the exceptions.
const AUDIT_COLUMNS = ["createdBy", "createdAt", "modifiedBy", "modifiedAt", "isDeleted"]
const EXEMPT = ["Session", "RolePermission", "UserDropdownUser", "UserDropdownRole"]

const schema = readFileSync(path.join(import.meta.dirname, "../prisma/schema.prisma"), "utf8")
const models = [...schema.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)].map(([, name, body]) => ({ name: name!, body: body! }))
const modelNames = new Set(models.map((m) => m.name))

/** Field names that are real columns, in declaration order (relation fields like `creator User?` aren't columns). */
const columns = (body: string) =>
  [...body.matchAll(/^\s+(\w+)\s+(\w+)/gm)].filter(([, , type]) => !modelNames.has(type!)).map(([, name]) => name!)

// Every migration's SQL, in one text.
const migrationsDir = path.join(import.meta.dirname, "../prisma/migrations")
const migrationsSql = readdirSync(migrationsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => readFileSync(path.join(migrationsDir, entry.name, "migration.sql"), "utf8"))
  .join("\n")

describe("prisma schema", () => {
  it.each(models.filter((m) => !EXEMPT.includes(m.name)).map((m) => [m.name, m.body]))("%s ends with the audit columns", (_, body) => {
    expect(columns(body).slice(-AUDIT_COLUMNS.length)).toEqual(AUDIT_COLUMNS)
  })

  // A write to a table clears the cached responses built from it only through this trigger
  // (platform/cache/db-events.plugin.ts). `npm run db:migrate` adds it; a migration written by hand must add it too,
  // or the table's cached lists never change (it happened to the stock transfer tables).
  it.each(models.map((m) => [m.name]))("%s has the notify_change cache trigger", (table) => {
    // Created, or kept from an older table by renaming it (Quotation, NumberSequence).
    expect(migrationsSql).toMatch(new RegExp(`(CREATE TRIGGER|RENAME TO) "${table}_notify_change"`))
  })

  // Cached data is cleared by the names of the tables it is built from: a route's `cache: [...]`, a `…Tables` list
  // passed to it, or `remember({ tables: [...] })`. A name that isn't a table is never cleared, so the data would stay
  // as first cached until it expires. Read from the source, since Fastify doesn't expose a route's config.
  it("caches only by tables that exist", () => {
    const sourceDir = path.join(import.meta.dirname, "../src")
    const sources = readdirSync(sourceDir, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
      .map((file) => [file, readFileSync(path.join(sourceDir, file), "utf8")] as const)
    const lists = sources.flatMap(([file, text]) =>
      [...text.matchAll(/\b(?:cache|tables|\w+Tables)\s*[:=]\s*\[([^\]]*)\]/g)].map(([, list]) => ({ file, list: list! })),
    )
    const named = lists.flatMap(({ file, list }) => [...list.matchAll(/"(\w+)"/g)].map(([, table]) => ({ file, table: table! })))

    expect(lists.length).toBeGreaterThan(30)
    expect(named.filter(({ table }) => !modelNames.has(table))).toEqual([])
  })
})
