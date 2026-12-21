import { dbEvents, listenTo } from "#cache/db-events.plugin.js"
import { logger } from "#core/logger.js"

// Live stock transfers. After every committed insert or update of a StockTransfer row, from any writer, its trigger
// (migration 20261204190000_stock_transfers) sends the id on this channel, and db-events passes it on. Clients
// then reload just those rows (GET /api/v1/stock-transfers/by-ids). Postgres doesn't store notifications: the ones sent
// while this server was disconnected are covered by the stream's `resync` (modules/system/events).
export const STOCK_TRANSFER_CHANGE_CHANNEL = "stock_transfer_change"

const log = logger.child({ module: "stock-transfers" })

/** Calls `onChange` with the id of every stock transfer that changes. Returns a function that stops watching. */
export async function watchStockTransferChanges(onChange: (id: number) => void): Promise<() => void> {
  const onNotification = (channel: string, payload: string) => {
    if (channel !== STOCK_TRANSFER_CHANGE_CHANNEL) return
    const id = parseStockTransferChange(payload)
    if (id !== null) onChange(id)
    else log.error({ payload }, "ignored an invalid stock_transfer_change notification")
  }

  dbEvents.on("notification", onNotification)
  await listenTo(STOCK_TRANSFER_CHANGE_CHANNEL)
  return () => {
    dbEvents.off("notification", onNotification)
  }
}

/** The trigger's payload (the stock transfer id as text), or null if it isn't one. */
export function parseStockTransferChange(payload: string): number | null {
  if (!/^[1-9]\d*$/.test(payload)) return null
  const id = Number(payload)
  return Number.isSafeInteger(id) ? id : null
}
