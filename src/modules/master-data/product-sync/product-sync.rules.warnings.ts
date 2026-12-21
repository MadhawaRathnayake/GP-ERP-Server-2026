import { SKU_RULE, warrantyMonths, type CmsProduct } from "./product-sync.rules.cms-product.js"
import type { FieldChange, SyncedField, SyncKind } from "./product-sync.rules.compare.js"

/** `blocking`: the change is never synced, not even automatically. */
export type Warning = { code: string; message: string; blocking: boolean }

export type WarningContext = {
  /** The SKU this entry had before, when Contentful changed it. */
  skuMovedFrom?: string
  /** The ERP's own spelling of the SKU, when it differs from Contentful's only in case or spaces. */
  erpSku?: string
  /** The category doesn't exist in the ERP yet: syncing creates it. */
  newCategory?: boolean
  /** New products with a SKU that breaks SKU_RULE are accepted only on the first run (they were there before the sync). */
  firstRun: boolean
  /** Stock on hand anywhere plus in transit: a product holding stock can't be deleted. */
  stock?: number
}

const FIELD_LABELS: Record<SyncedField, string> = {
  title: "name",
  description: "description",
  category: "category",
  brand: "brand",
  modelNumber: "model number",
  manufacturer: "manufacturer",
  countryOfOrigin: "country of origin",
  imageUrl: "image",
  documentUrl: "PDF document",
  warrantyText: "warranty text",
  forSale: "for sale",
  discontinued: "discontinued",
  isDeleted: "deleted",
}

/** Fields people already know a product by: a change is worth a second look before syncing. */
const WATCHED_FIELDS: SyncedField[] = ["title", "modelNumber", "brand", "category", "manufacturer", "warrantyText"]

const warning = (code: string, message: string, blocking = false): Warning => ({ code, message, blocking })

/** modelNumber → MODEL_NUMBER_CHANGED */
function changedCode(field: SyncedField): string {
  const snakeCase = field.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase()
  return `${snakeCase}_CHANGED`
}

function skuWarnings(kind: SyncKind, sku: string | undefined, ctx: WarningContext): Warning[] {
  const warnings: Warning[] = []
  if (ctx.skuMovedFrom) {
    const message = `Contentful changed this product's SKU from ${ctx.skuMovedFrom} to ${sku}. A SKU never changes: put ${ctx.skuMovedFrom} back in Contentful, or make a new product for the new SKU.`
    warnings.push(warning("SKU_CHANGED", message, true))
  }
  if (kind === "create" && sku && !SKU_RULE.test(sku)) {
    if (ctx.firstRun) {
      warnings.push(warning("SKU_IRREGULAR", `The SKU ${sku} isn't 15 capital letters and digits. It's kept as it is because it already existed.`))
    } else {
      warnings.push(warning("SKU_IRREGULAR", `The SKU ${sku} isn't 15 capital letters and digits (e.g. INVSOLS6EH1P6KL). Correct it in Contentful before it's used.`, true))
    }
  }
  if (ctx.erpSku && sku && ctx.erpSku !== sku) {
    warnings.push(warning("SKU_SPELLING", `Contentful writes the SKU as ${sku}, the ERP as ${ctx.erpSku}. The ERP keeps ${ctx.erpSku}.`))
  }
  return warnings
}

function watchedFieldWarnings(changes: FieldChange[]): Warning[] {
  const replacedValues = changes.filter((change) => WATCHED_FIELDS.includes(change.field) && change.erp !== null)
  return replacedValues.map((change) => {
    const newValue = change.cms === null ? "removed" : `now "${String(change.cms)}"`
    return warning(changedCode(change.field), `The ${FIELD_LABELS[change.field]} changes: was "${String(change.erp)}", ${newValue}.`)
  })
}

function removalWarnings(changes: FieldChange[], ctx: WarningContext): Warning[] {
  const warnings: Warning[] = []
  const newValueOf = (field: SyncedField) => changes.find((change) => change.field === field)?.cms
  if (newValueOf("isDeleted") === true) {
    warnings.push(warning("DELETED", "Contentful marks this product deleted: syncing deletes it in the ERP."))
    if (ctx.stock) {
      warnings.push(warning("HAS_STOCK", `It still holds ${ctx.stock} in stock, so it can't be deleted until that stock is 0 (adjust or transfer it first).`))
    }
  }
  if (newValueOf("isDeleted") === false) {
    warnings.push(warning("RESTORED", "Contentful brought this product back: syncing restores it in the ERP."))
  }
  // A change exists only when the values differ, so a null new value means the ERP had one.
  if (newValueOf("imageUrl") === null) warnings.push(warning("IMAGE_REMOVED", "The image is removed in Contentful."))
  if (newValueOf("description") === null) warnings.push(warning("DESCRIPTION_REMOVED", "The description is removed in Contentful."))
  return warnings
}

function statusWarnings(kind: SyncKind, changes: FieldChange[], cms: CmsProduct | null): Warning[] {
  const warnings: Warning[] = []
  const isNew = kind === "create"
  const becomesNotForSale = changes.some((change) => change.field === "forSale" && change.cms === false)
  if (becomesNotForSale || (isNew && cms?.forSale === false)) {
    warnings.push(warning("NOT_FOR_SALE", "Contentful marks this product as not for sale."))
  }
  const becomesDiscontinued = changes.some((change) => change.field === "discontinued" && change.cms === true)
  if (becomesDiscontinued || (isNew && cms?.discontinued)) {
    warnings.push(warning("DISCONTINUED", "Contentful marks this product as discontinued."))
  }
  return warnings
}

function newProductWarning(cms: CmsProduct | null): Warning {
  const months = warrantyMonths(cms?.warrantyText) ?? 0
  return warning(
    "NEW_PRODUCT",
    `A new product in the ERP with price 0.00, cost 0.00, counted by quantity, warranty ${months} months: set the right values on the product page after syncing.`,
  )
}

/** The warnings shown before Sync, in the order they're listed. */
export function warningsFor(kind: SyncKind, changes: FieldChange[], cms: CmsProduct | null, ctx: WarningContext): Warning[] {
  const warnings = skuWarnings(kind, cms?.sku, ctx)
  if (kind === "update" || kind === "delete") {
    warnings.push(...watchedFieldWarnings(changes), ...removalWarnings(changes, ctx))
  }
  warnings.push(...statusWarnings(kind, changes, cms))
  if (ctx.newCategory && cms?.category) {
    warnings.push(warning("NEW_CATEGORY", `The category "${cms.category}" doesn't exist in the ERP: syncing creates it.`))
  }
  if (kind === "create") warnings.push(newProductWarning(cms))
  return warnings
}
