import { collectionNames, createdAtOf, readCollection, sha256 } from "./old-erp.backup.js"
import { day, table } from "./old-erp.markdown.js"
import { COLLECTIONS, STEPS } from "./old-erp.plan.js"

/** Step 0: every collection of the backup, its fingerprint and where it goes. */
export async function inventory(dir: string) {
  const names = collectionNames(dir)
  const rows = await Promise.all(
    names.map(async (name) => {
      let first: Date | null = null
      let last: Date | null = null
      const read = readCollection(dir, name, (record) => {
        const at = createdAtOf(record._id)
        if (!at) return
        if (!first || at < first) first = at
        if (!last || at > last) last = at
      })
      const [count, hash] = await Promise.all([read, sha256(dir, name)])
      return { name, count, first, last, hash, plan: COLLECTIONS[name] }
    }),
  )

  const problems = [
    ...rows.filter((r) => !r.plan).map((r) => `\`${r.name}\` (${r.count} records) has no place in the plan.`),
    ...Object.keys(COLLECTIONS).filter((name) => !names.includes(name)).map((name) => `\`${name}\` is in the plan but not in this backup.`),
  ]
  const order = (step: number | null | undefined) => step ?? STEPS.length
  rows.sort((a, b) => order(a.plan?.step) - order(b.plan?.step) || a.name.localeCompare(b.name))

  const document = [
    "# Step 0: what the backup holds",
    "",
    `${names.length} collections, ${rows.reduce((sum, r) => sum + r.count, 0)} records. Every file was read to its end.`,
    "",
    "## Problems",
    "",
    ...(problems.length ? problems.map((p) => `- ${p}`) : ["None: every collection has a place in the plan."]),
    "",
    "## Order of the migration",
    "",
    table(["Step", "What", "Why here"], STEPS.map((s) => [s.no, s.name, s.why])),
    "",
    "## Collections",
    "",
    "First and last are when the oldest and newest record still in the backup was made.",
    "",
    table(
      ["Step", "Old collection", "Records", "First", "Last", "New tables", "Note"],
      rows.map((r) => [r.plan?.step ?? "–", r.name, r.count, day(r.first), day(r.last), r.plan?.tables ?? "**Not planned**", r.plan?.note]),
    ),
    "",
    "## Fingerprints (SHA-256)",
    "",
    "They prove which backup these records were made from: the same file always gives the same fingerprint.",
    "",
    table(["File", "SHA-256"], rows.map((r) => [`${r.name}.bson`, `\`${r.hash}\``])),
    "",
  ].join("\n")
  return { document, problems }
}
