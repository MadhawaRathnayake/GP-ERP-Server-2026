import { db } from "#core/db.js"
import { logger } from "#core/logger.js"
import { getSettings, today } from "#modules/admin/settings/settings.service.js"

// Active quotations are offers. One that nobody has dated or changed in 3 months is an offer the customer didn't take
// up: once a day the server marks it autoCancelled, so lists and overviews show only real open work. Reopening (or any
// edit) sets modifiedAt, which gives it another 3 months. Confirmed quotations are never touched: the customer paid or
// got credit, so a person must invoice or cancel them. Started by server.ts, not by the app, so tests don't run it.

const SYSTEM_USER_EMAIL = "system@gundapower.com"
const DAY_MS = 24 * 60 * 60 * 1000
export const AUTO_CANCEL_REASON = "No activity for 3 months"

const log = logger.child({ module: "quotations" })

/** Marks the old active quotations autoCancelled; returns how many. */
export async function autoCancelOldQuotations(): Promise<number> {
  const cutoff = today((await getSettings()).timezone)
  cutoff.setUTCMonth(cutoff.getUTCMonth() - 3)
  const system = await db.user.findUnique({ where: { email: SYSTEM_USER_EMAIL }, select: { id: true } })
  const now = new Date()
  if (!system) log.warn(`${SYSTEM_USER_EMAIL} not found: auto-cancelled quotations are recorded without a user`)
  const { count } = await db.quotation.updateMany({
    where: {
      status: "active",
      isDeleted: false,
      quotationDate: { lt: cutoff },
      // A change by a person gives it 3 more months. modifiedBy null is the import or a migration, not a person.
      OR: [{ modifiedBy: null }, { modifiedAt: { lt: cutoff } }],
    },
    data: {
      status: "autoCancelled",
      cancelReason: AUTO_CANCEL_REASON,
      cancelledBy: system?.id ?? null,
      cancelledAt: now,
      modifiedBy: system?.id ?? null,
      modifiedAt: now,
    },
  })
  if (count > 0) log.info({ count, cutoff }, "auto-cancelled old active quotations")
  return count
}

/** Runs it now and then once a day. Returns a function that stops it. */
export function startQuotationExpiry(): () => void {
  const run = () => void autoCancelOldQuotations().catch((err: unknown) => log.error({ err }, "auto-cancelling quotations failed"))
  run()
  const timer = setInterval(run, DAY_MS)
  timer.unref()
  return () => clearInterval(timer)
}
