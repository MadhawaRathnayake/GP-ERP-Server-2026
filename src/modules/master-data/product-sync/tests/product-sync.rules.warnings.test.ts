import { describe, expect, it } from "vitest"
import { toCmsProduct, type CmsProduct } from "../product-sync.rules.cms-product.js"
import { compare, type ErpProduct } from "../product-sync.rules.compare.js"
import { warningsFor } from "../product-sync.rules.warnings.js"

// Entries as the production space has them (2026-12-16), trimmed to the fields that matter.
const both = {
  id: "prod1",
  fields: {
    sku: "INVSOLS6EH1P6KL",
    category: "Solar Inverter",
    productName: "S6-EH1P6K-L-PRO",
    productDescription: "Single Phase - Hybrid",
    productImages: [{ sys: { type: "Link", linkType: "Asset", id: "img1" } }],
    countryOfOrigin: "China ",
    manufacturer: "Ginlong Technologies Co., Ltd.",
    warranty: "\t10 Years",
    price: 0,
    displayName: "Solis 6 kW Single-Phase Hybrid Inverter S6-EH1P6K-L-PRO",
    brand: "Solis",
    modelNumber: "S6-EH1P6K-L-PRO",
    description: "The Solis S6-EH1P6K-L-PRO is a 6 kW single-phase hybrid inverter.",
    forSell: true,
    discontinued: true,
  },
}
const url = (id: string) => `https://images.ctfassets.net/x/${id}.png`

const erpOf = (cms: CmsProduct): ErpProduct => {
  const { contentfulEntryId: _a, contentfulReplacementEntryId: _b, ...rest } = cms
  return rest
}

describe("warningsFor", () => {
  const cms = toCmsProduct("INVSOLS6EH1P6KL", both, null, url)
  const codes = (w: { code: string; blocking: boolean }[]) => w.map((x) => (x.blocking ? `${x.code}!` : x.code))

  it("blocks a SKU changed in Contentful", () => {
    const result = compare(cms, null)!
    expect(codes(warningsFor(result.kind, result.changes, cms, { skuMovedFrom: "INVSOLS6EH1P6KX", firstRun: false }))).toContain("SKU_CHANGED!")
  })

  it("warns about name, model, brand and category changes, and deleting a product with stock", () => {
    const erp = { ...erpOf(cms), title: "Old", modelNumber: "OLD-1", brand: "Ginlong", category: "Inverters" }
    const result = compare({ ...cms, isDeleted: true }, erp)!
    expect(codes(warningsFor(result.kind, result.changes, { ...cms, isDeleted: true }, { firstRun: false, stock: 3 }))).toEqual([
      "TITLE_CHANGED",
      "CATEGORY_CHANGED",
      "BRAND_CHANGED",
      "MODEL_NUMBER_CHANGED",
      "DELETED",
      "HAS_STOCK",
    ])
  })

  it("doesn't warn when a field is filled for the first time", () => {
    const result = compare(cms, { ...erpOf(cms), brand: null })!
    expect(warningsFor(result.kind, result.changes, cms, { firstRun: false })).toEqual([])
  })

  it("accepts an irregular SKU on the first run only", () => {
    const odd = { ...cms, sku: "ELALCLLG68XXXX", discontinued: false }
    const result = compare(odd, null)!
    expect(codes(warningsFor(result.kind, result.changes, odd, { firstRun: true }))).toEqual(["SKU_IRREGULAR", "NEW_PRODUCT"])
    expect(codes(warningsFor(result.kind, result.changes, odd, { firstRun: false }))).toEqual(["SKU_IRREGULAR!", "NEW_PRODUCT"])
  })

  it("says when syncing creates a category, and when the ERP spells the SKU differently", () => {
    const result = compare(cms, { ...erpOf(cms), sku: "invsols6eh1p6kl", category: "Other" })!
    expect(codes(warningsFor(result.kind, result.changes, cms, { firstRun: false, newCategory: true, erpSku: "invsols6eh1p6kl" }))).toEqual([
      "SKU_SPELLING",
      "CATEGORY_CHANGED",
      "NEW_CATEGORY",
    ])
  })
})
