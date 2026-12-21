import { dbEvents, listenTo } from "#cache/db-events.plugin.js"
import { logger } from "#core/logger.js"

// Live repair invoices. After every committed insert or update of an Invoice row with a repair, from any writer, its
// trigger Invoice_notify_repair_invoice_change (migration 20261208090100_repair_invoices) sends the id on this channel,
// and db-events passes it on. Clients then reload just those rows (GET /api/v1/repair-invoices/by-ids). Postgres doesn't
// store notifications: the ones sent while this server was disconnected are covered by the stream's `resync`
// (modules/system/events).
export const REPAIR_INVOICE_CHANGE_CHANNEL = "repair_invoice_change"

const log = logger.child({ module: "repair-invoices" })

/** Calls `onChange` with the id of every repair invoice that changes. Returns a function that stops watching. */
export async function watchRepairInvoiceChanges(onChange: (id: number) => void): Promise<() => void> {
  const onNotification = (channel: string, payload: string) => {
    if (channel !== REPAIR_INVOICE_CHANGE_CHANNEL) return
    const id = parseRepairInvoiceChange(payload)
    if (id !== null) onChange(id)
    else log.error({ payload }, "ignored an invalid repair_invoice_change notification")
  }

  dbEvents.on("notification", onNotification)
  await listenTo(REPAIR_INVOICE_CHANGE_CHANNEL)
  return () => {
    dbEvents.off("notification", onNotification)
  }
}

/** The trigger's payload (the invoice's id as text), or null if it isn't one. */
export function parseRepairInvoiceChange(payload: string): number | null {
  if (!/^[1-9]\d*$/.test(payload)) return null
  const id = Number(payload)
  return Number.isSafeInteger(id) ? id : null
}
