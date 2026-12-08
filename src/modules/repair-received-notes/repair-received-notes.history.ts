import type { Prisma, RepairJobAction, RepairReceivedNoteStatus } from "#generated/prisma/client.js"
import type { Actor } from "#security/auth.plugin.js"

// The history of a repair job (docs/plans/after-sales.md D20): one row per step, cancel and reopen, appended in the
// transaction that makes the change and never edited. The RRN and its Repair both show it.

type Tx = Prisma.TransactionClient

/** The job's history as a response shows it, oldest first. */
export const jobHistory = {
  where: { isDeleted: false },
  orderBy: { id: "asc" },
  select: {
    id: true,
    action: true,
    repairId: true,
    fromStatus: true,
    toStatus: true,
    reason: true,
    creator: { select: { id: true, name: true } },
    createdAt: true,
  },
} satisfies Prisma.RepairReceivedNote$eventsArgs

export interface JobEvent {
  repairReceivedNoteId: number
  repairId?: number | null
  action: RepairJobAction
  fromStatus: RepairReceivedNoteStatus | null
  toStatus: RepairReceivedNoteStatus
  reason?: string | null
}

export function recordJobEvent(tx: Tx, event: JobEvent, actor: Actor) {
  return tx.repairJobEvent.create({ data: { ...event, createdBy: actor.id } })
}

/** The status the job was at when it was last cancelled; null when the history doesn't say (cancelled before it was kept). */
export async function statusCancelledAt(tx: Tx, repairReceivedNoteId: number) {
  const event = await tx.repairJobEvent.findFirst({
    where: { repairReceivedNoteId, action: "cancelled", isDeleted: false },
    orderBy: { id: "desc" },
    select: { fromStatus: true },
  })
  return event?.fromStatus ?? null
}
