// A SKU can have a `product` entry, a `replacementProduct` entry, or both (the same item). Each value is taken from the
// new (website-era) field of either entry first, then from the old (ERP-era) field: the old ones hold short codes
// ("S6-EH1P6K-L-PRO", "Single Phase - Hybrid") where the new ones hold the real name and description. The product
// entry comes before the replacement entry (docs/plans/contentful-products.md §3).

export type EntryFields = Record<string, unknown>
export type Entry = { id: string; fields: EntryFields }

/** The product as Contentful has it, in ERP terms. Saved on each change (`ProductSync.values`) and synced from there. */
export type CmsProduct = {
  sku: string
  title: string
  description: string | null
  category: string | null
  manufacturer: string | null
  countryOfOrigin: string | null
  imageUrl: string | null
  documentUrl: string | null
  isDeleted: boolean
  brand: string | null
  modelNumber: string | null
  warrantyText: string | null
  forSale: boolean
  discontinued: boolean
  contentfulEntryId: string | null
  contentfulReplacementEntryId: string | null
}

/** Every new SKU: exactly 15 characters, A–Z and 0–9 (padded with X). Older SKUs that break it are kept as they are. */
export const SKU_RULE = /^[A-Z0-9]{15}$/

export function skuKey(sku: string): string {
  return sku.trim().toUpperCase()
}

const NOT_APPLICABLE = /^n\/?a$/i

/** Trimmed text with runs of spaces and tabs made one space; empty and "N/A" are null. Cut to `max`. */
export function text(value: unknown, max = 5000): string | null {
  if (typeof value !== "string") return null
  const clean = value.replace(/[ \t]+/g, " ").trim()
  if (!clean || NOT_APPLICABLE.test(clean)) return null
  return clean.slice(0, max)
}

const shortText = (value: unknown) => text(value, 200)

/** "SRI LANKA", "Sri lanka " → "Sri Lanka". */
function countryName(value: unknown): string | null {
  const name = text(value, 100)
  if (name === null) return null
  return name.toLowerCase().replace(/\b\p{L}/gu, (letter) => letter.toUpperCase())
}

/** The id of a linked asset; a field may hold one link or a list of them (then the first counts). */
export function linkedAssetId(value: unknown): string | null {
  const link: unknown = Array.isArray(value) ? value[0] : value
  if (typeof link !== "object" || link === null || !("sys" in link)) return null
  return (link as { sys: { id?: string } }).sys.id ?? null
}

/** "10 Years" → 120, "6 Month ( Electric Motor Only )" → 6; null when no number of years or months is given. */
export function warrantyMonths(value: string | null | undefined): number | null {
  const match = value?.match(/(\d+(?:\.\d+)?)\s*(years?|yrs?|y|months?|m)\b/i)
  if (!match) return null
  const amount = Number(match[1])
  const isMonths = /^m/i.test(match[2]!)
  return Math.round(isMonths ? amount : amount * 12)
}

/** Reads values over a SKU's entries, in the order they count. */
function entryReader(entries: EntryFields[], assetUrl: (id: string) => string | null) {
  /** The first non-empty value: each field in turn, over every entry. */
  function firstText(fieldNames: string[], clean: (value: unknown) => string | null = text): string | null {
    for (const fieldName of fieldNames) {
      for (const fields of entries) {
        const value = clean(fields[fieldName])
        if (value !== null) return value
      }
    }
    return null
  }

  function firstFlag(fieldName: string): boolean | undefined {
    for (const fields of entries) {
      const value = fields[fieldName]
      if (typeof value === "boolean") return value
    }
    return undefined
  }

  function firstAssetUrl(fieldName: string): string | null {
    for (const fields of entries) {
      const id = linkedAssetId(fields[fieldName])
      if (id) return assetUrl(id)
    }
    return null
  }

  return { firstText, firstFlag, firstAssetUrl }
}

/**
 * The product as Contentful has it, from its entries. Either entry may be missing, not both. `assetUrl` turns an asset
 * id into its https URL.
 */
export function toCmsProduct(sku: string, product: Entry | null, replacement: Entry | null, assetUrl: (id: string) => string | null): CmsProduct {
  const deciding = product ?? replacement
  if (!deciding) throw new Error(`SKU ${sku} has neither a product nor a replacement entry`)
  const entries = [product, replacement].filter((entry) => entry !== null).map((entry) => entry.fields)
  const { firstText, firstFlag, firstAssetUrl } = entryReader(entries, assetUrl)
  return {
    sku,
    title: firstText(["displayName", "productName"], shortText) ?? sku,
    description: firstText(["description", "productDescription"]),
    category: firstText(["category"], shortText),
    manufacturer: firstText(["manufacturer", "productManufacturer"], shortText),
    countryOfOrigin: firstText(["countryOfOrigin"], countryName),
    imageUrl: firstAssetUrl("productImages"),
    documentUrl: firstAssetUrl("pdfDocument"),
    // Deleted is the product entry's alone; a SKU only the replacement list has goes by that entry.
    isDeleted: deciding.fields.deleted === true,
    brand: firstText(["brand"], shortText),
    modelNumber: firstText(["modelNumber", "modelName"], shortText),
    warrantyText: firstText(["warranty", "warrantyPeriod"], shortText),
    forSale: firstFlag("forSell") ?? true,
    discontinued: firstFlag("discontinued") ?? false,
    contentfulEntryId: product?.id ?? null,
    contentfulReplacementEntryId: replacement?.id ?? null,
  }
}
