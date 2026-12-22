import { describe, expect, it, vi } from "vitest"
import type { Prisma } from "#generated/prisma/client.js"
import type { Actor } from "#security/auth.plugin.js"
import type { ApprovalScreen } from "../approvals.rules.js"
import { approveOnSave, savedStatus } from "../approvals.service.js"

vi.mock("#core/db.js", () => ({ db: {} }))

const screens: ApprovalScreen[] = ["INTERNAL_REQUISITIONS", "PURCHASE_ORDERS", "STOCK_TRANSFERS", "STOCK_ADJUSTMENTS"]
const actor = { id: "USER00001" } as Actor

function fakeTx(rule: { isRequired: boolean } | null) {
  const tx = {
    approvalRule: { findUnique: vi.fn().mockResolvedValue(rule) },
    approval: { create: vi.fn().mockResolvedValue({ id: 1 }) },
  }
  return { tx, client: tx as unknown as Prisma.TransactionClient }
}

describe.each(screens)("%s", (screen) => {
  it("saves as pending when the screen's rule requires approval", async () => {
    const { tx, client } = fakeTx({ isRequired: true })
    expect(await savedStatus(screen, client)).toBe("pending")
    expect(tx.approvalRule.findUnique).toHaveBeenCalledWith({ where: { id: screen }, select: { isRequired: true } })
  })

  it("saves as pending when nobody has saved the screen's rule yet", async () => {
    expect(await savedStatus(screen, fakeTx(null).client)).toBe("pending")
  })

  it("saves as approved when the screen's rule doesn't require approval", async () => {
    expect(await savedStatus(screen, fakeTx({ isRequired: false }).client)).toBe("approved")
  })

  it("records an automatic approval for the document, by the actor, in the given transaction", async () => {
    const { tx, client } = fakeTx(null)
    await approveOnSave(client, screen, 42, actor)
    expect(tx.approval.create).toHaveBeenCalledTimes(1)
    expect(tx.approval.create).toHaveBeenCalledWith({
      data: { screen, documentId: 42, decision: "approved", reason: null, isAutomatic: true, createdBy: "USER00001" },
    })
  })
})
