// `npm run old-erp -- <inventory | users | all> <backup dir> [--out <dir>]`
// Reads a mongodump folder of the old ERP and writes the migration's records (Markdown). Uses no database.
// `npm run old-erp -- import-users <backup dir> [--database <name>] [--apply]`
// Shows what step 1 would add to the database of DATABASE_URL. Only --apply, with that database's name, adds it.
// On a server: `node dist/src/modules/old-erp-migration/old-erp.cli.js …`.
import { mkdirSync, statSync, writeFileSync } from "node:fs"
import path from "node:path"
import { parseArgs } from "node:util"
import { inventory } from "./old-erp.inventory.js"
import { day } from "./old-erp.markdown.js"
import { users } from "./old-erp.users.js"

const STEPS = {
  inventory: { file: "00-inventory.md", run: inventory },
  users: { file: "01-users.md", run: users },
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: "string", default: "src/modules/old-erp-migration/records" },
    apply: { type: "boolean", default: false },
    database: { type: "string" },
  },
})
const [name, dir] = positionals
const steps = name === "all" ? Object.values(STEPS) : name === "inventory" || name === "users" ? [STEPS[name]] : []
if ((steps.length === 0 && name !== "import-users") || !dir) {
  console.error("Usage: npm run old-erp -- <inventory | users | all> <backup dir> [--out <dir>]")
  console.error("       npm run old-erp -- import-users <backup dir> [--database <name>] [--apply]")
  process.exit(1)
}

if (name === "import-users") {
  // Loaded only here: the records need neither a database nor its settings.
  const { importUsers } = await import("./old-erp.users.import.js")
  await importUsers(dir, values)
} else {
  const backupDate = statSync(path.join(dir, "users.bson")).mtime
  // A folder per backup: records of an earlier backup stay as they were.
  const out = path.join(values.out, day(backupDate))
  mkdirSync(out, { recursive: true })
  const records = await Promise.all(steps.map(async ({ file, run }) => ({ file, ...(await run(dir)) })))
  for (const { file, document, problems } of records) {
    writeFileSync(path.join(out, file), document)
    console.log(`${path.join(out, file)}: ${problems.length} problems`)
    for (const problem of problems) console.log(`  - ${problem}`)
    if (problems.length > 0) process.exitCode = 1
  }
}
