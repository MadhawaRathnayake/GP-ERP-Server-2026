import { describe, expect, it } from "vitest"
import { text, toCmsProduct, warrantyMonths } from "../product-sync.rules.cms-product.js"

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
const oldOnly = {
  id: "prod2",
  fields: { sku: "SPHS6EH80KEC261", category: "System Packages", productName: "Solis 80kW Hybrid Inverter", productDescription: "N/A", countryOfOrigin: "SRI LANKA", manufacturer: "N/A", deleted: false },
}
const replacementOnly = {
  id: "rep1",
  fields: { sku: "DEYMENBORDXXXXX", productName: "Main Board", category: "Spare Parts", productManufacturer: "Deye", warrantyPeriod: "6 Months", displayName: "Deye Main Board" },
}
const url = (id: string) => `https://images.ctfassets.net/x/${id}.png`

describe("toCmsProduct", () => {
  it("takes the new fields first, then the old ones, cleaned", () => {
    expect(toCmsProduct("INVSOLS6EH1P6KL", both, null, url)).toEqual({
      sku: "INVSOLS6EH1P6KL",
      title: "Solis 6 kW Single-Phase Hybrid Inverter S6-EH1P6K-L-PRO",
      description: "The Solis S6-EH1P6K-L-PRO is a 6 kW single-phase hybrid inverter.",
      category: "Solar Inverter",
      manufacturer: "Ginlong Technologies Co., Ltd.",
      countryOfOrigin: "China",
      imageUrl: "https://images.ctfassets.net/x/img1.png",
      documentUrl: null,
      isDeleted: false,
      brand: "Solis",
      modelNumber: "S6-EH1P6K-L-PRO",
      warrantyText: "10 Years",
      forSale: true,
      discontinued: true,
      contentfulEntryId: "prod1",
      contentfulReplacementEntryId: null,
    })
  })

  it("uses the old fields when the new ones are missing; N/A is empty; countries get one spelling", () => {
    const cms = toCmsProduct("SPHS6EH80KEC261", oldOnly, null, url)
    expect(cms).toMatchObject({ title: "Solis 80kW Hybrid Inverter", description: null, manufacturer: null, countryOfOrigin: "Sri Lanka", brand: null, forSale: true, discontinued: false })
  })

  it("fills a SKU only the replacement list has from that entry", () => {
    expect(toCmsProduct("DEYMENBORDXXXXX", null, replacementOnly, url)).toMatchObject({
      title: "Deye Main Board",
      manufacturer: "Deye",
      warrantyText: "6 Months",
      contentfulEntryId: null,
      contentfulReplacementEntryId: "rep1",
    })
  })

  it("prefers a new field of the replacement entry to an old field of the product entry", () => {
    const product = { id: "p", fields: { sku: "X", productName: "CODE-1" } }
    const replacement = { id: "r", fields: { sku: "X", displayName: "Full name" } }
    expect(toCmsProduct("X", product, replacement, url).title).toBe("Full name")
  })

  it("needs at least one entry", () => {
    expect(() => toCmsProduct("X", null, null, url)).toThrow()
  })
})

describe("warrantyMonths", () => {
  it.each([
    ["10 Years", 120],
    ["12 Years/ 30 Years Linear Performance Warranty", 144],
    ["6 Month ( Electric Motor Only )", 6],
    ["Lifetime", null],
    [null, null],
  ])("%s → %s", (text, months) => expect(warrantyMonths(text)).toBe(months))
})

describe("text", () => {
  it.each([
    ["  two   words\t", "two words"],
    ["N/A", null],
    ["na", null],
    ["", null],
    [5, null],
  ])("%j → %j", (value, expected) => expect(text(value)).toBe(expected))
})
