import { z } from "zod"
import { pageQuery, pageResult } from "#http/pagination.js"

const status = z.enum(["pending", "synced", "autoSynced", "superseded"])
const value = z.union([z.string(), z.boolean()]).nullable()

export const syncChangeResult = z.object({
  id: z.number().int(),
  productId: z.string().nullable().describe("null until a new product is synced"),
  sku: z.string(),
  contentfulEntryId: z.string(),
  kind: z.enum(["create", "update", "delete"]),
  changes: z
    .array(z.object({ field: z.string(), erp: value, cms: value }))
    .describe("Field by field: the ERP's value when it was found and Contentful's (category by name)"),
  warnings: z
    .array(z.object({ code: z.string(), message: z.string(), blocking: z.boolean() }))
    .describe("Show before Sync. A blocking one (e.g. SKU_CHANGED) means it can't be synced, not even automatically"),
  status,
  syncedAt: z.date().nullable(),
  error: z.string().nullable().describe("Why the automatic sync after 24 hours failed; a person syncs it after fixing the cause"),
  createdAt: z.date().describe("When the change was found; synced automatically 24 hours later"),
  modifiedBy: z.string().nullable().describe("Who synced it; null when synced automatically by a server without the system user"),
})

export const syncChangePage = pageResult(syncChangeResult)

export const listChangesQuery = pageQuery.extend({
  status: status.optional().describe("Leave out for every status: with `sku`, a product's history from Contentful"),
  sku: z.string().trim().min(1).optional().describe("Case-insensitive partial match on SKU"),
})

export const changeIdParams = z.object({ id: z.coerce.number().int().positive() })

export const checkNowBody = z.object({
  full: z.boolean().default(false).describe("Read every product in Contentful, not only what changed since the last synced change"),
})
export const checkNowResult = z.object({ found: z.number().int().describe("New changes found") })

export const syncAllResult = z.object({
  synced: z.number().int(),
  failed: z.array(z.object({ id: z.number().int(), sku: z.string(), message: z.string() })),
})

export const syncSummaryResult = z.object({
  pending: z.number().int(),
  blocked: z.number().int().describe("Pending changes a blocking warning keeps from syncing"),
})

export const webhookHeaders = z.object({ "x-webhook-secret": z.string().optional() })
export const webhookResult = z.object({ checkAt: z.date().describe("Contentful is checked then, unless another call moves it a minute later") })

export type ListChangesQuery = z.infer<typeof listChangesQuery>
