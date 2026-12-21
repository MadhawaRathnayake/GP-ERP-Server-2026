import { dbEvents, listenTo } from "#cache/db-events.plugin.js"
import { logger } from "#core/logger.js"

// Live repair received notes. After every committed insert or update of a RepairReceivedNote row, from any writer, its
// trigger (migration 20261206090000_repair_received_notes) sends the id on this channel, and db-events passes it on.
// Clients then reload just those rows (GET /api/v1/repair-received-notes/by-ids). Postgres doesn't store notifications:
// the ones sent while this server was disconnected are covered by the stream's `resync` (modules/system/events).
export const REPAIR_RECEIVED_NOTE_CHANGE_CHANNEL = "repair_received_note_change"

const log = logger.child({ module: "repair-received-notes" })

/** Calls `onChange` with the id of every repair received note that changes. Returns a function that stops watching. */
export async function watchRepairReceivedNoteChanges(onChange: (id: number) => void): Promise<() => void> {
  const onNotification = (channel: string, payload: string) => {
    if (channel !== REPAIR_RECEIVED_NOTE_CHANGE_CHANNEL) return
    const id = parseRepairReceivedNoteChange(payload)
    if (id !== null) onChange(id)
    else log.error({ payload }, "ignored an invalid repair_received_note_change notification")
  }

  dbEvents.on("notification", onNotification)
  await listenTo(REPAIR_RECEIVED_NOTE_CHANGE_CHANNEL)
  return () => {
    dbEvents.off("notification", onNotification)
  }
}

/** The trigger's payload (the note's id as text), or null if it isn't one. */
export function parseRepairReceivedNoteChange(payload: string): number | null {
  if (!/^[1-9]\d*$/.test(payload)) return null
  const id = Number(payload)
  return Number.isSafeInteger(id) ? id : null
}
