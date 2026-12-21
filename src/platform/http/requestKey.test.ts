import { describe, expect, it, vi } from "vitest"
import type { Prisma } from "#generated/prisma/client.js"
import { BadRequestError } from "./errors.js"
import { documentMadeWith, readRequestKey } from "./requestKey.js"

const KEY = "3F2504E0-4F89-41D3-9A0C-0305E82C3301"

describe("readRequestKey", () => {
  it("gives the key of a valid UUID, in lower case", () => {
    expect(readRequestKey({ "idempotency-key": KEY })).toBe(KEY.toLowerCase())
  })

  it("gives undefined when the header is missing", () => {
    expect(readRequestKey({})).toBeUndefined()
  })

  it("refuses a key that isn't a UUID", () => {
    expect(() => readRequestKey({ "idempotency-key": "abc" })).toThrow(BadRequestError)
    expect(() => readRequestKey({ "idempotency-key": "" })).toThrow(BadRequestError)
    expect(() => readRequestKey({ "idempotency-key": [KEY, KEY] })).toThrow(BadRequestError)
  })
})

describe("documentMadeWith", () => {
  const fakeTx = (rows: { id: number }[]) => {
    const tx = { $executeRaw: vi.fn().mockResolvedValue(1), $queryRaw: vi.fn().mockResolvedValue(rows) }
    return tx as typeof tx & Prisma.TransactionClient
  }

  it("does nothing without a key", async () => {
    const tx = fakeTx([])
    expect(await documentMadeWith(tx, "Quotation", undefined)).toBeNull()
    expect(tx.$executeRaw).not.toHaveBeenCalled()
    expect(tx.$queryRaw).not.toHaveBeenCalled()
  })

  it("locks the key, then gives the id of the document it made", async () => {
    const tx = fakeTx([{ id: 7 }])
    expect(await documentMadeWith(tx, "Invoice", KEY)).toBe(7)
    expect(tx.$executeRaw).toHaveBeenCalledOnce()
  })

  it("gives null for a key not used yet", async () => {
    expect(await documentMadeWith(fakeTx([]), "Repair", KEY)).toBeNull()
  })
})
