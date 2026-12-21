import type { CmsProduct } from "./product-sync.rules.cms-product.js"

/** The same values as the ERP holds them now (category by name). */
export type ErpProduct = Omit<CmsProduct, "contentfulEntryId" | "contentfulReplacementEntryId">

/** The fields compared, in the order a change lists them. The SKU isn't one: it never changes. */
export const SYNCED_FIELDS = [
  "title",
  "description",
  "category",
  "brand",
  "modelNumber",
  "manufacturer",
  "countryOfOrigin",
  "imageUrl",
  "documentUrl",
  "warrantyText",
  "forSale",
  "discontinued",
  "isDeleted",
] as const satisfies readonly (keyof ErpProduct)[]
export type SyncedField = (typeof SYNCED_FIELDS)[number]

type FieldValue = string | boolean | null
export type FieldChange = { field: SyncedField; erp: FieldValue; cms: FieldValue }
export type SyncKind = "create" | "update" | "delete"
export type ProductDifference = { kind: SyncKind; changes: FieldChange[] }

function isSameValue(field: SyncedField, erp: FieldValue, cms: FieldValue): boolean {
  if (field === "category" && typeof erp === "string" && typeof cms === "string") return erp.toLowerCase() === cms.toLowerCase()
  return erp === cms
}

function creationOf(cms: CmsProduct): ProductDifference | null {
  if (cms.isDeleted) return null
  const filledFields = SYNCED_FIELDS.filter((field) => field !== "isDeleted" && cms[field] !== null)
  return { kind: "create", changes: filledFields.map((field) => ({ field, erp: null, cms: cms[field] })) }
}

function updateOf(cms: CmsProduct, erp: ErpProduct): ProductDifference | null {
  const differentFields = SYNCED_FIELDS.filter((field) => !isSameValue(field, erp[field], cms[field]))
  if (differentFields.length === 0) return null
  const changes = differentFields.map((field) => ({ field, erp: erp[field], cms: cms[field] }))
  const isBeingDeleted = cms.isDeleted && !erp.isDeleted
  return { kind: isBeingDeleted ? "delete" : "update", changes }
}

/**
 * What syncing would change, or null when nothing. `create`: Contentful has it, the ERP doesn't (a product deleted in
 * Contentful isn't created). `delete`: deleted in Contentful (its `deleted` field) while live in the ERP.
 */
export function compare(cms: CmsProduct, erp: ErpProduct | null): ProductDifference | null {
  if (!erp) return creationOf(cms)
  return updateOf(cms, erp)
}
