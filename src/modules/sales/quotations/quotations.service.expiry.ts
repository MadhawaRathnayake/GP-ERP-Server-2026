import { db } from "#core/db.js"
import { logger } from "#core/logger.js"
import { getSettings, today } from "#modules/admin/settings/settings.service.js"

// Active quotations are offers. One that nobody has dated or changed in 3 days is marked expired, once a day, so users
// see which offers have gone quiet. Expired is only a mark (owner's decision): the quotation can still be edited,
// confirmed and invoiced like an active one. Days count in the company's timezone, like the quotation date: one dated
// the 1st expires on the 5th, once 3 whole days have passed. Confirmed quotations are never touched: the customer paid
// or got credit, so a person must invoice or cancel them. Started by server.ts, not by the app, so tests don't run it.

const SYSTEM_USER_EMAIL = "system@gundapower.com"
const DAY_MS = 24 * 60 * 60 * 1000
const EXPIRY_DAYS = 3
export const EXPIRY_REASON = "No activity for 3 days"

const log = logger.child({ module: "quotations" })

/** Marks the old active quotations expired; returns how many. */
export async function expireOldQuotations(): Promise<number> {
  const cutoff = today((await getSettings()).timezone)
  cutoff.setUTCDate(cutoff.getUTCDate() - EXPIRY_DAYS)
  const system = await db.user.findUnique({ where: { email: SYSTEM_USER_EMAIL }, select: { id: true } })
  const now = new Date()
  if (!system) log.warn(`${SYSTEM_USER_EMAIL} not found: expired quotations are recorded without a user`)
  const { count } = await db.quotation.updateMany({
    where: {
      status: "active",
      isDeleted: false,
      quotationDate: { lt: cutoff },
      // A change by a person gives it 3 more days. modifiedBy null is the import or a migration, not a person.
      OR: [{ modifiedBy: null }, { modifiedAt: { lt: cutoff } }],
    },
    data: {
      status: "expired",
      cancelReason: EXPIRY_REASON,
      cancelledBy: system?.id ?? null,
      cancelledAt: now,
      modifiedBy: system?.id ?? null,
      modifiedAt: now,
    },
  })
  if (count > 0) log.info({ count, cutoff }, "expired old active quotations")
  return count
}

/** Runs it now and then once a day. Returns a function that stops it. */
export function startQuotationExpiry(): () => void {
  const run = () => void expireOldQuotations().catch((err: unknown) => log.error({ err }, "expiring quotations failed"))
  run()
  const timer = setInterval(run, DAY_MS)
  timer.unref()
  return () => clearInterval(timer)
}
