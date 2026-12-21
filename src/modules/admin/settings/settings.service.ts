import { env } from "#config/env.js"
import type { Setting, VatMethod } from "#generated/prisma/client.js"
import { cache } from "#cache/cache.js"
import { db } from "#core/db.js"
import { BadRequestError } from "#http/errors.js"
import type { Actor } from "#security/auth.plugin.js"
import type { UpdateSettingsBody } from "./settings.schema.js"

export interface Settings {
  currency: string
  country: string
  timezone: string
  vatRate: number // percent; a number, not a Decimal, because the settings are cached as JSON
  vatMethod: VatMethod // which VAT rate a quotation or invoice line uses (docs/decisions/document-amounts.md A2)
  afterSalesEmailCc: string[]
  modifiedAt: string | null
}

const toSettings = ({ currency, country, timezone, vatRate, vatMethod, afterSalesEmailCc, modifiedAt }: Setting): Settings => ({
  currency,
  country,
  timezone,
  vatRate: vatRate.toNumber(),
  vatMethod,
  afterSalesEmailCc,
  modifiedAt: modifiedAt?.toISOString() ?? null,
})

/**
 * Company-wide settings. Use anywhere:  const { currency, timezone } = await getSettings()
 * Cached in Redis and dropped on any change to the Setting table. The row is created from .env defaults on first use.
 */
export function getSettings(): Promise<Settings> {
  // The key names the cached shape: a release that changes Settings raises it, so a copy cached before is never read.
  return cache.remember({ tables: ["Setting"], key: "settings:2" }, async () =>
    toSettings(
      await db.setting.upsert({
        where: { id: 1 },
        update: {},
        create: {
          id: 1,
          currency: env.DEFAULT_CURRENCY,
          country: env.DEFAULT_COUNTRY,
          timezone: env.DEFAULT_TIMEZONE,
          vatRate: env.DEFAULT_VAT_RATE,
        },
      }),
    ),
  )
}

export async function updateSettings(data: UpdateSettingsBody, actor: Actor): Promise<Settings> {
  // Repair and warranty invoices still charge every part at the company's rate (calculation version 1), so with
  // perProduct a part would carry a different VAT there than on a sales invoice. Allowed once they follow it
  // (docs/plans/document-amounts.md).
  if (data.vatMethod === "perProduct") {
    throw new BadRequestError("Each product's own VAT rate can't be turned on yet: repair and warranty invoices don't use it")
  }
  await getSettings() // make sure the row exists
  return toSettings(await db.setting.update({ where: { id: 1 }, data: { ...data, modifiedBy: actor.id, modifiedAt: new Date() } }))
}

/** Today's date in the company timezone, as a @db.Date value. */
export function today(timezone: string) {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date()) // en-CA gives YYYY-MM-DD
  return new Date(`${day}T00:00:00.000Z`)
}
