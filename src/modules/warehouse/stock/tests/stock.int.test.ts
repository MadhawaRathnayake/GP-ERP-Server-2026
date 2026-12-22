import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { App } from "#app.js"
import { dbEvents } from "#cache/db-events.plugin.js"
import { db } from "#core/db.js"
import { cleanupTestUsers, keepApprovalRule, mainWarehouseId, replacementWarehouseId, signIn, startApp, type TestUser } from "#test/helpers.js"
import { STOCK_CHANGE_CHANNEL } from "../stock.events.js"
import { checkStock } from "../stock.service.js"

let app: App
let user: TestUser // can view, create and edit products, and adjust their stock
let outsider: TestUser // signed in, no product permissions
let productId: string
let mainId: number // the Main warehouse's id
let restoreAdjustmentRule: () => Promise<void>

/** The product's stock as GET /stock and the live event send it, with `onHand` in Main. */
const stockOf = (onHand: number, stockVersion: unknown) => ({
  id: productId,
  stockAvailable: onHand,
  stockCommitted: 0,
  stockInTransit: 0,
  stockOnHand: [{ warehouseId: mainId, onHand, reserved: 0 }],
  stockVersion,
})

/** Resolves with the next stock_change payload for `id` (sent by the trigger once the change commits). */
function nextStockChange(id: string): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const onNotification = (channel: string, payload: string) => {
      const level = JSON.parse(payload) as Record<string, unknown>
      if (channel !== STOCK_CHANGE_CHANNEL || level.id !== id) return
      dbEvents.off("notification", onNotification)
      resolve(level)
    }
    dbEvents.on("notification", onNotification)
  })
}

const adjustStock = async (quantity: number) =>
  app.inject({
    method: "POST",
    url: `/api/v1/products/${productId}/stock-adjustments`,
    headers: { cookie: user.cookie },
    payload: { warehouseId: await mainWarehouseId(), quantity, reason: "Stock test" },
  })

beforeAll(async () => {
  app = await startApp()
  mainId = await mainWarehouseId()
  user = await signIn(app, ["PRODUCTS.VIEW", "PRODUCTS.CREATE", "PRODUCTS.EDIT", "PRODUCTS.ADJUST_STOCK"])
  outsider = await signIn(app, ["DASHBOARD.VIEW"])
  restoreAdjustmentRule = await keepApprovalRule("STOCK_ADJUSTMENTS", false)
  const categoryId = (await db.category.create({ data: { name: `TEST-${Date.now()}` } })).id
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/products",
    headers: { cookie: user.cookie },
    payload: { sku: `TEST-${Date.now()}`, title: "Stock test", categoryId, warrantyMonths: 0, trackingType: "quantity" },
  })
  productId = res.json().id
  await adjustStock(5)
})

afterAll(async () => {
  await restoreAdjustmentRule()
  const testProduct = { product: { sku: { startsWith: "TEST-" } } }
  await db.stockAdjustment.deleteMany({ where: testProduct })
  await db.priceMovement.deleteMany({ where: testProduct })
  await db.costMovement.deleteMany({ where: testProduct })
  await db.stockMovement.deleteMany({ where: testProduct })
  await db.stockLevel.deleteMany({ where: testProduct })
  await db.product.deleteMany({ where: { sku: { startsWith: "TEST-" } } })
  await db.category.deleteMany({ where: { name: { startsWith: "TEST-" } } })
  await cleanupTestUsers()
  await app.close()
})

describe("stock", () => {
  it("requires PRODUCTS.VIEW", async () => {
    const url = "/api/v1/stock"
    const res = await app.inject({ url, headers: { cookie: outsider.cookie } })
    expect(res.statusCode).toBe(403)
    expect(res.json().error.details).toEqual({ permission: "PRODUCTS.VIEW" })
  })

  it("lists the stock of every active product", async () => {
    const res = await app.inject({ url: "/api/v1/stock", headers: { cookie: user.cookie } })
    expect(res.statusCode).toBe(200)
    const level = res.json().find((level: { id: string }) => level.id === productId)
    // Not 0: the opening stock was added by an adjustment, which is a stock change.
    expect(level).toEqual(stockOf(5, expect.any(Number)))
    expect(level.stockVersion).toBeGreaterThan(0)
  })

  it("gives a stock change a higher version and announces it after the commit", async () => {
    const before = (await app.inject({ url: `/api/v1/products/${productId}`, headers: { cookie: user.cookie } })).json().stockVersion
    const announced = nextStockChange(productId)

    const res = await adjustStock(-2)
    expect(res.statusCode).toBe(200)
    const { product } = res.json()
    expect(product.stockVersion).toBeGreaterThan(before)
    expect(product).toMatchObject(stockOf(3, product.stockVersion))
    expect(await announced).toEqual(stockOf(3, product.stockVersion))
  })

  it("keeps the version when an edit doesn't change stock", async () => {
    const before = (await app.inject({ url: `/api/v1/products/${productId}`, headers: { cookie: user.cookie } })).json()
    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/products/${productId}`,
      headers: { cookie: user.cookie },
      payload: { title: "Stock test (renamed)" },
    })
    expect(res.json().stockVersion).toBe(before.stockVersion)
  })

  it("streams stock changes to a signed-in browser (GET /api/v1/events)", async () => {
    const address = await app.listen({ port: 0, host: "127.0.0.1" })
    const res = await fetch(`${address}/api/v1/events`, { headers: { cookie: user.cookie } })
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toBe("text/event-stream; charset=utf-8")

    const reader = res.body!.getReader()
    const decoder = new TextDecoder()
    let text = ""
    // The stream is open once the retry line arrives; only then is the change sure to reach it.
    while (!text.includes("retry:")) text += decoder.decode((await reader.read()).value, { stream: true })

    const saved = (await adjustStock(4)).json().product
    const expected = `event: stock\ndata: ${JSON.stringify(stockOf(7, saved.stockVersion))}\n\n`
    while (!text.includes(expected)) text += decoder.decode((await reader.read()).value, { stream: true })
    await reader.cancel()
  })

  it("lists a product's stock movements, newest first (GET /api/v1/stock/movements)", async () => {
    const res = await app.inject({ url: `/api/v1/stock/movements?productId=${productId}&limit=2`, headers: { cookie: user.cookie } })
    expect(res.statusCode).toBe(200)
    const { data, total } = res.json()
    expect(total).toBe(3) // +5, −2, +4
    expect(data).toEqual([
      expect.objectContaining({ kind: "adjusted", warehouseId: mainId, quantity: 4, balanceAfter: 7, remarks: "Stock test", creator: expect.any(Object) }),
      expect.objectContaining({ kind: "adjusted", warehouseId: mainId, quantity: -2, balanceAfter: 3 }),
    ])

    const forbidden = await app.inject({ url: `/api/v1/stock/movements?productId=${productId}`, headers: { cookie: outsider.cookie } })
    expect(forbidden.statusCode).toBe(403)
  })

  it("checks that every figure adds up (GET /api/v1/stock/check), with each adjustment in Main", async () => {
    const res = await app.inject({ url: "/api/v1/stock/check", headers: { cookie: user.cookie } })
    expect(res.statusCode).toBe(200)
    expect(res.json().filter((row: { productId: string }) => row.productId === productId)).toEqual([])
    const movements = await db.stockMovement.findMany({ where: { productId }, select: { kind: true, warehouse: { select: { name: true } } } })
    expect(movements.every((movement) => movement.kind === "adjusted" && movement.warehouse !== null)).toBe(true)

    // A figure written past the stock module is reported.
    await db.product.update({ where: { id: productId }, data: { stockAvailable: { increment: 1 } } })
    expect(await checkStock([productId])).toEqual([{ productId, sku: expect.any(String), problem: "8 available, but 7 on hand − 0 committed − 0 reserved = 7" }])
    await db.product.update({ where: { id: productId }, data: { stockAvailable: { decrement: 1 } } })
  })

  it("reports a product with more units recorded than its stock, wherever they were last seen", async () => {
    const replacementId = await replacementWarehouseId()
    const serials = Array.from({ length: 8 }, (_, n) => `TEST-STOCKCHECK-${productId}-${n}`)
    await db.serialItem.createMany({ data: serials.map((serialNumber, n) => ({ productId, serialNumber, warehouseId: n < 4 ? mainId : replacementId })) })
    try {
      expect(await checkStock([productId])).toEqual([
        { productId, sku: expect.any(String), problem: "8 units recorded with the company, but only 7 in stock (on hand and in transit)" },
      ])
    } finally {
      await db.serialItem.deleteMany({ where: { serialNumber: { in: serials } } })
    }
  })
})
