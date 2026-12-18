// `npm run db:install` — sets up a new, empty database in one step, then `npm run db:seed` adds the first user.
// Applies prisma/baseline/install.sql (the structure every migration ends in, without the old-system data fixes some
// of them carry) and records each migration in prisma/migrations as applied, with the checksum Prisma would store, so
// `npm run db:deploy` then applies the ones added after it (`BASELINE_ENDS_AT`). Refuses any database that already has tables.
import "dotenv/config"
import { createHash, randomUUID } from "node:crypto"
import { readFileSync, readdirSync } from "node:fs"
import path from "node:path"
import pg from "pg"

const root = path.resolve(import.meta.dirname, "..")
const migrationsDir = path.join(root, "prisma/migrations")
// The last migration install.sql already contains. Later ones are applied by `npm run db:deploy`, so recording them
// here would mark them applied without running them. Move it forward whenever install.sql is regenerated.
const BASELINE_ENDS_AT = "20261215130000_grn_serial_goods_in_stock"

const url = process.env.DATABASE_URL
if (!url) {
  console.error("Set DATABASE_URL in .env to the new database first.")
  process.exit(1)
}

const client = new pg.Client({ connectionString: url })
await client.connect()
try {
  const { rows } = await client.query<{ count: string }>(
    "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'",
  )
  if (Number(rows[0]?.count) > 0) {
    console.error(`${client.database} already has tables: db:install is only for a new, empty database. Nothing was changed.`)
    process.exit(1)
  }

  const migrations = readdirSync(migrationsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .filter((name) => name <= BASELINE_ENDS_AT)
    .sort()

  // One transaction: a failure leaves the database empty, ready to try again.
  await client.query("BEGIN")
  await client.query(readFileSync(path.join(root, "prisma/baseline/install.sql"), "utf8"))
  await client.query(`
    CREATE TABLE public._prisma_migrations (
      id character varying(36) NOT NULL PRIMARY KEY,
      checksum character varying(64) NOT NULL,
      finished_at timestamp with time zone,
      migration_name character varying(255) NOT NULL,
      logs text,
      rolled_back_at timestamp with time zone,
      started_at timestamp with time zone DEFAULT now() NOT NULL,
      applied_steps_count integer DEFAULT 0 NOT NULL
    )`)
  for (const name of migrations) {
    const checksum = createHash("sha256").update(readFileSync(path.join(migrationsDir, name, "migration.sql"))).digest("hex")
    await client.query(
      "INSERT INTO public._prisma_migrations (id, checksum, finished_at, migration_name, applied_steps_count) VALUES ($1, $2, now(), $3, 1)",
      [randomUUID(), checksum, name],
    )
  }
  await client.query("COMMIT")
  console.log(`✔ ${client.database} installed; ${migrations.length} migrations recorded as applied. Next: npm run db:deploy (the newer migrations), then npm run db:seed`)
} catch (err) {
  await client.query("ROLLBACK").catch(() => {})
  console.error("Install failed, nothing was changed:", err)
  process.exitCode = 1
} finally {
  await client.end()
}
