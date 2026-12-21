import { describe, expect, it, vi } from "vitest"
import type { Prisma } from "#generated/prisma/client.js"
import { lockProducts } from "../stock.service.js"

function fakeTx() {
  const queryRaw = vi.fn().mockResolvedValue([])
  return { tx: { $queryRaw: queryRaw } as unknown as Prisma.TransactionClient, queryRaw }
}

describe("lockProducts", () => {
  it("locks each product once, in id order, FOR UPDATE", async () => {
    const { tx, queryRaw } = fakeTx()
    await lockProducts(tx, ["PROD000003", "PROD000001", "PROD000003", "PROD000002", "PROD000001"])

    expect(queryRaw).toHaveBeenCalledTimes(1)
    const sql = queryRaw.mock.calls[0]![0] as TemplateStringsArray
    const text = sql.join("?")
    expect(text).toContain(`FROM "Product"`)
    expect(text).toContain("ORDER BY id FOR UPDATE")
    expect((queryRaw.mock.calls[0]![1] as Prisma.Sql).values).toEqual(["PROD000001", "PROD000002", "PROD000003"])
  })

  it("runs no query when there is nothing to lock", async () => {
    const { tx, queryRaw } = fakeTx()
    await lockProducts(tx, [])
    expect(queryRaw).not.toHaveBeenCalled()
  })
})
