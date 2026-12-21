import { logger } from "#core/logger.js"
import { contentfulConfigured } from "./product-sync.contentful.js"
import { findChanges } from "./product-sync.service.check.js"
import { SyncRunningError } from "./product-sync.errors.js"
import { autoSyncDueChanges } from "./product-sync.service.sync.js"

// When Contentful is checked. Contentful calls the webhook on every publish, often many times in a row, so a check
// starts one minute after the latest call. Nothing is kept in the database: on start the server checks once, which
// catches whatever changed while it was down. Started by server.ts, not by the app, so tests don't run it.

const WAIT_AFTER_WEBHOOK_MS = 60_000
const AUTO_SYNC_EVERY_MS = 10 * 60_000

const log = logger.child({ module: "product-sync" })
let checkTimer: NodeJS.Timeout | undefined

/** The webhook: (re)sets the check one minute from now. Returns when it starts. */
export function checkContentfulSoon(): Date {
  checkAfter(WAIT_AFTER_WEBHOOK_MS)
  return new Date(Date.now() + WAIT_AFTER_WEBHOOK_MS)
}

function checkAfter(ms: number) {
  clearTimeout(checkTimer)
  checkTimer = setTimeout(() => void check(), ms)
  checkTimer.unref()
}

async function check() {
  try {
    await findChanges()
  } catch (err) {
    // Another check (e.g. Check now) is still reading and may have read too early for the change announced: try again.
    if (err instanceof SyncRunningError) checkAfter(WAIT_AFTER_WEBHOOK_MS)
    else log.error({ err }, "checking Contentful for product changes failed")
  }
}

/** Checks Contentful now and starts the automatic sync after 24 hours. Returns a function that stops both. */
export function startProductSync(): () => void {
  if (contentfulConfigured()) checkAfter(0)
  const autoSync = () => void autoSyncDueChanges().catch((err: unknown) => log.error({ err }, "automatic product sync failed"))
  autoSync()
  const autoSyncTimer = setInterval(autoSync, AUTO_SYNC_EVERY_MS)
  autoSyncTimer.unref()
  return () => {
    clearTimeout(checkTimer)
    clearInterval(autoSyncTimer)
  }
}
