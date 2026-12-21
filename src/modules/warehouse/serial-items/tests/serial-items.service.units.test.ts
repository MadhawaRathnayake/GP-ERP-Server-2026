import { describe, expect, it, vi } from "vitest"
import type { Prisma } from "#generated/prisma/client.js"
import type { Actor } from "#security/auth.plugin.js"
import { moveUnitIfStill } from "../serial-items.service.units.js"

vi.mock("#core/db.js", () => ({ db: {} }))

const actor = { id: "USER00001" } as Actor

function fakeTx(count: number) {
  const calls: string[] = []
  const tx = {
    $queryRaw: vi.fn(async () => void calls.push("lock")),
    serialItem: { updateMany: vi.fn(async () => (calls.push("update"), { count })) },
    serialItemMovement: { create: vi.fn(async () => void calls.push("movement")) },
  }
  return { tx, calls, client: tx as unknown as Prisma.TransactionClient }
}

const move = { from: "sold", to: "replaced", invoiceId: 77, remarks: "Replaced under TS-1" } as const

describe("moveUnitIfStill", () => {
  it("locks the unit, moves it only while still in the from status, then records a movement on the invoice", async () => {
    const { tx, calls, client } = fakeTx(1)
    await moveUnitIfStill(client, 5, move, actor)
    expect(calls).toEqual(["lock", "update", "movement"])
    expect(tx.$queryRaw.mock.calls[0]).toContain(5)
    expect(tx.serialItem.updateMany).toHaveBeenCalledWith({
      where: { id: 5, status: "sold" },
      data: { status: "replaced", modifiedBy: "USER00001", modifiedAt: expect.any(Date) },
    })
    expect(tx.serialItemMovement.create).toHaveBeenCalledWith({
      data: { serialItemId: 5, fromStatus: "sold", toStatus: "replaced", invoiceId: 77, remarks: "Replaced under TS-1", createdBy: "USER00001" },
    })
  })

  it("keeps the unit's invoice and warehouse", async () => {
    const { tx, client } = fakeTx(1)
    await moveUnitIfStill(client, 5, move, actor)
    const { data } = (tx.serialItem.updateMany.mock.calls[0] as unknown as [{ data: object }])[0]
    expect(data).not.toHaveProperty("invoiceId")
    expect(data).not.toHaveProperty("warehouseId")
  })

  it("writes no movement when the unit is no longer in the from status", async () => {
    const { tx, calls, client } = fakeTx(0)
    await moveUnitIfStill(client, 5, { ...move, from: "replaced", to: "sold" }, actor)
    expect(calls).toEqual(["lock", "update"])
    expect(tx.serialItemMovement.create).not.toHaveBeenCalled()
  })
})
