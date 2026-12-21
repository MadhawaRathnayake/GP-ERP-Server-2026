import { describe, expect, it } from "vitest"
import { toCmsProduct, type CmsProduct } from "../product-sync.rules.cms-product.js"
import { compare, type ErpProduct } from "../product-sync.rules.compare.js"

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

describe("compare", () => {
  const cms = toCmsProduct("INVSOLS6EH1P6KL", both, null, url)

  it("creates a product the ERP doesn't have, but not one deleted in Contentful", () => {
    expect(compare(cms, null)?.kind).toBe("create")
    expect(compare({ ...cms, isDeleted: true }, null)).toBeNull()
  })

  it("lists only the fields that differ; category in any case is the same", () => {
    const erp = { ...erpOf(cms), title: "S6-EH1P6K-L-PRO", category: "solar inverter" }
    expect(compare(cms, erp)).toEqual({ kind: "update", changes: [{ field: "title", erp: "S6-EH1P6K-L-PRO", cms: cms.title }] })
    expect(compare(cms, erpOf(cms))).toBeNull()
  })

  it("deletes a live product Contentful marks deleted, and nothing for one already deleted", () => {
    expect(compare({ ...cms, isDeleted: true }, erpOf(cms))?.kind).toBe("delete")
    expect(compare({ ...cms, isDeleted: true }, { ...erpOf(cms), isDeleted: true })).toBeNull()
  })
})
