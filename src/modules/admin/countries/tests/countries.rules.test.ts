import { describe, expect, it } from "vitest"
import { COUNTRIES } from "../countries.rules.js"
import { countryCode } from "../countries.schema.js"

describe("COUNTRIES", () => {
  it("has every ISO 3166-1 country once, each with a name", () => {
    expect(Object.keys(COUNTRIES)).toHaveLength(249)
    for (const [code, name] of Object.entries(COUNTRIES)) {
      expect(code).toMatch(/^[A-Z]{3}$/)
      expect(name).not.toBe("")
    }
    expect(COUNTRIES.LKA).toBe("Sri Lanka")
    expect(COUNTRIES.KEN).toBe("Kenya")
  })
})

describe("countryCode", () => {
  it("takes an alpha-3 code in any case", () => {
    expect(countryCode.parse(" lka ")).toBe("LKA")
  })

  it.each(["LK", "XXX", "Sri Lanka", "", "toString"])("rejects %j", (value) => {
    expect(countryCode.safeParse(value).success).toBe(false)
  })
})
