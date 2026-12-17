import { env } from "#config/env.js"
import { ContentfulOffError, ContentfulRefusedError } from "./product-sync.errors.js"

// Reads Contentful with the Delivery API (read-only, published content only). The sync is one way, Contentful → ERP,
// so the management token is never used here. An entry unpublished or deleted in Contentful is simply not listed:
// products are retired through the entry's own `deleted` field.

const PAGE_SIZE = 500 // Contentful allows 1000, but a page of 1000 entries with their assets can pass its 7 MB answer limit
const SKUS_PER_REQUEST = 50
const MAX_WAIT_SECONDS = 60
// Reaches back before the cutoff: entries updated in the same second as the last synced one, and ones the CDN shows
// late, would otherwise be missed. Re-reading is harmless: an unchanged product makes no change, and a pending change
// that would sync the same is kept.
const READ_BACK_MS = 15 * 60_000

/** A product or replacement product entry, its fields in the default locale. */
export type ContentfulEntry = { sys: { id: string; updatedAt: string }; fields: Record<string, unknown> }
type Asset = { sys: { id: string }; fields: { file?: { url?: string } } }
type EntriesPage = { items: ContentfulEntry[]; total: number; includes?: { Asset?: Asset[] } }

export const contentfulConfigured = () => !!env.CONTENTFUL_PRODUCTS_SPACE_ID && !!env.CONTENTFUL_PRODUCTS_ACCESS_TOKEN

const baseUrl = () => `https://cdn.contentful.com/spaces/${env.CONTENTFUL_PRODUCTS_SPACE_ID}/environments/${env.CONTENTFUL_ENVIRONMENT}`

/** Waits and tries again while Contentful is rate limiting or failing. */
async function get<T>(url: string): Promise<T> {
  if (!contentfulConfigured()) throw new ContentfulOffError()
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${env.CONTENTFUL_PRODUCTS_ACCESS_TOKEN}` } })
    if ((res.status === 429 || res.status >= 500) && attempt < 6) {
      const waitSeconds = Math.min(Number(res.headers.get("x-contentful-ratelimit-reset") ?? attempt), MAX_WAIT_SECONDS)
      await new Promise((resolve) => setTimeout(resolve, waitSeconds * 1000))
      continue
    }
    if (!res.ok) throw new ContentfulRefusedError(res.status, await contentfulMessage(res))
    return (await res.json()) as T
  }
}

/** Contentful's own explanation, e.g. an unknown content type, for the person reading the error. */
async function contentfulMessage(res: Response) {
  const body = (await res.json().catch(() => ({}))) as { message?: string; details?: { errors?: { name?: string; value?: unknown }[] } }
  const details = (body.details?.errors ?? []).map((e) => `${e.name} ${String(e.value)}`).join(", ")
  return [body.message, details].filter(Boolean).join(" ")
}

/** Every entry of the content type matching `filter` (query parameters), with the https URLs of the assets they link. */
async function readEntries(contentType: string, filter: Record<string, string>) {
  const entries: ContentfulEntry[] = []
  const assetUrls = new Map<string, string>()
  // Oldest first, so an entry published during the read lands at the end instead of shifting the pages already read.
  for (let skip = 0; ; skip += PAGE_SIZE) {
    const query = new URLSearchParams({ content_type: contentType, order: "sys.updatedAt,sys.id", limit: String(PAGE_SIZE), skip: String(skip), ...filter })
    const page = await get<EntriesPage>(`${baseUrl()}/entries?${query}`)
    entries.push(...page.items)
    for (const asset of page.includes?.Asset ?? []) {
      const url = asset.fields.file?.url
      if (url) assetUrls.set(asset.sys.id, url.startsWith("//") ? `https:${url}` : url)
    }
    if (skip + PAGE_SIZE >= page.total) return { entries, assetUrls }
  }
}

/** Entries changed since `since` (reaching back READ_BACK_MS); every entry when it is null. */
export const entriesChangedSince = (contentType: string, since: Date | null) =>
  readEntries(contentType, since ? { "sys.updatedAt[gte]": new Date(since.getTime() - READ_BACK_MS).toISOString() } : {})

/** The entries with these SKUs. */
export async function entriesWithSkus(contentType: string, skus: string[]) {
  const entries: ContentfulEntry[] = []
  const assetUrls = new Map<string, string>()
  for (let i = 0; i < skus.length; i += SKUS_PER_REQUEST) {
    const found = await readEntries(contentType, { "fields.sku[in]": skus.slice(i, i + SKUS_PER_REQUEST).join(",") })
    entries.push(...found.entries)
    for (const [id, url] of found.assetUrls) assetUrls.set(id, url)
  }
  return { entries, assetUrls }
}
