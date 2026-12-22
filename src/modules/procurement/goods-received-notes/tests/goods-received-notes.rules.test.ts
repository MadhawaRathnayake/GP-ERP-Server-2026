import { describe, expect, it } from "vitest"
import { lineBalance, stockToFollow } from "../goods-received-notes.rules.js"

describe("lineBalance", () => {
  it("shows short, excess or neither", () => {
    expect(lineBalance(10, 7)).toEqual({ shortQuantity: 3, excessQuantity: 0 })
    expect(lineBalance(10, 12)).toEqual({ shortQuantity: 0, excessQuantity: 2 })
    expect(lineBalance(10, 10)).toEqual({ shortQuantity: 0, excessQuantity: 0 })
  })
})

describe("stockToFollow", () => {
  const before = [
    { productId: "PROD000001", quantity: 5 },
    { productId: "PROD000002", quantity: 3 },
  ]

  it("moves only each product's difference in the same warehouse", () => {
    const after = [
      { productId: "PROD000001", quantity: 2 },
      { productId: "PROD000002", quantity: 4 },
      { productId: "PROD000003", quantity: 1 },
    ]
    expect(stockToFollow(before, after, false)).toEqual({
      takeBack: [{ productId: "PROD000001", quantity: 3 }],
      putIn: [
        { productId: "PROD000002", quantity: 1 },
        { productId: "PROD000003", quantity: 1 },
      ],
    })
  })

  it("takes a product left out back in full", () => {
    expect(stockToFollow(before, [{ productId: "PROD000001", quantity: 5 }], false)).toEqual({
      takeBack: [{ productId: "PROD000002", quantity: 3 }],
      putIn: [],
    })
  })

  it("moves everything when the warehouse changes", () => {
    const after = [{ productId: "PROD000001", quantity: 5 }]
    expect(stockToFollow(before, after, true)).toEqual({ takeBack: before, putIn: after })
  })
})
