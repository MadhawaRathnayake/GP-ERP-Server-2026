import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { createReadStream, readdirSync } from "node:fs"
import path from "node:path"
import { createInterface } from "node:readline"
import { pipeline } from "node:stream/promises"

// Reads a `mongodump` folder of the old ERP. Nothing here writes to it.
// Needs `bsondump` (MongoDB Database Tools) on the PATH.

export type OldRecord = Record<string, unknown> & { _id: string }

export const collectionNames = (dir: string) =>
  readdirSync(dir)
    .filter((file) => file.endsWith(".bson"))
    .map((file) => file.slice(0, -".bson".length))
    .sort()

/** Calls `each` for every document, in the backup's order. Fails unless bsondump read the whole file. */
export async function readCollection(dir: string, name: string, each: (record: OldRecord) => void): Promise<number> {
  const child = spawn("bsondump", [path.join(dir, `${name}.bson`)], { stdio: ["ignore", "pipe", "pipe"] })
  let messages = ""
  child.stderr.setEncoding("utf8").on("data", (text: string) => (messages += text))
  const closed = new Promise<number | null>((resolve, reject) => child.on("error", reject).on("close", resolve))
  // Handled here too, so a missing bsondump is reported by the await below and not as an unhandled rejection.
  closed.catch(() => {})

  let count = 0
  for await (const line of createInterface({ input: child.stdout })) {
    if (!line) continue
    each(fromExtendedJson(JSON.parse(line)) as OldRecord)
    count++
  }
  const exitCode = await closed
  const found = /(\d+) objects? found/.exec(messages)?.[1]
  if (exitCode !== 0 || found === undefined || Number(found) !== count) {
    throw new Error(`${name}.bson wasn't read completely (${count} read, bsondump found ${found ?? "?"}): ${messages.trim()}`)
  }
  return count
}

export async function sha256(dir: string, name: string): Promise<string> {
  const hash = createHash("sha256")
  await pipeline(createReadStream(path.join(dir, `${name}.bson`)), hash)
  return hash.digest("hex")
}

/**
 * MongoDB's Extended JSON to plain values: ids as text, dates as Date. Every number stays text, exactly as the backup
 * has it, so an amount never passes through a JS number.
 */
export function fromExtendedJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(fromExtendedJson)
  if (value === null || typeof value !== "object") return value
  const object = value as Record<string, unknown>
  if (typeof object.$oid === "string") return object.$oid
  if ("$date" in object) {
    const date = object.$date as string | { $numberLong: string }
    return new Date(typeof date === "string" ? date : Number(date.$numberLong))
  }
  for (const type of ["$numberInt", "$numberLong", "$numberDouble", "$numberDecimal"]) {
    if (type in object) return String(object[type])
  }
  return Object.fromEntries(Object.entries(object).map(([key, inner]) => [key, fromExtendedJson(inner)]))
}

/** An ObjectId starts with the second it was made. Null for ids of another kind. */
export const createdAtOf = (id: unknown): Date | null =>
  typeof id === "string" && /^[0-9a-f]{24}$/.test(id) ? new Date(parseInt(id.slice(0, 8), 16) * 1000) : null
