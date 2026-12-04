import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { App } from "#app.js"
import { db } from "#core/db.js"
import { cleanupTestUsers, signIn, startApp, type TestUser } from "#test/helpers.js"

// GET /customers/sync, /suppliers/sync and /products/sync (src/platform/http/pagination.ts → Sync): every live row in
// lean form, then only what changed, whoever changed it. Writes one test customer, supplier and product, removed after.

let app: App
let viewer: TestUser
let noAccess: TestUser
const stamp = Date.now()
const ids = { customer: "", supplier: "", product: "" }

beforeAll(async () => {
  app = await startApp()
  viewer = await signIn(app, ["CUSTOMERS.VIEW", "SUPPLIERS.VIEW", "PRODUCTS.VIEW"])
  noAccess = await signIn(app, [])
  const category = await db.category.findFirstOrThrow({ where: { isDeleted: false }, select: { id: true } })
  ids.customer = (await db.customer.create({ data: { code: `TEST-${stamp}`, type: "B2C", name: `Test Customer ${stamp}`, country: "LK" } })).id
  ids.supplier = (await db.supplier.create({ data: { code: `TEST-${stamp}`, name: `Test Supplier ${stamp}`, country: "LK" } })).id
  ids.product = (
    await db.product.create({ data: { sku: `TEST-${stamp}`, title: `Test Product ${stamp}`, categoryId: category.id, price: 100, cost: 60, warrantyMonths: 0, trackingType: "quantity" } })
  ).id
})

afterAll(async () => {
  await db.product.deleteMany({ where: { sku: `TEST-${stamp}` } })
  await db.supplier.deleteMany({ where: { code: `TEST-${stamp}` } })
  await db.customer.deleteMany({ where: { code: `TEST-${stamp}` } })
  await cleanupTestUsers()
  await app.close()
})

interface Sync {
  rows: { id: string; isDeleted: boolean; [field: string]: unknown }[]
  syncedAt: string
}

async function sync(list: string, since?: string): Promise<Sync> {
  const res = await app.inject({ url: `/api/v1/${list}/sync`, query: since ? { since } : {}, headers: { cookie: viewer.cookie } })
  expect(res.statusCode).toBe(200)
  return res.json()
}

const lists = [
  { list: "customers", id: () => ids.customer, count: () => db.customer.count({ where: { isDeleted: false } }) },
  { list: "suppliers", id: () => ids.supplier, count: () => db.supplier.count({ where: { isDeleted: false } }) },
  { list: "products", id: () => ids.product, count: () => db.product.count({ where: { isDeleted: false } }) },
] as const

describe.each(lists)("GET /$list/sync", ({ list, id, count }) => {
  it("needs the list's VIEW", async () => {
    expect((await app.inject({ url: `/api/v1/${list}/sync`, headers: { cookie: noAccess.cookie } })).statusCode).toBe(403)
  })

  it("sends every live row, and the database's time", async () => {
    const before = Date.now()
    const { rows, syncedAt } = await sync(list)
    expect(rows.length).toBe(await count())
    expect(rows.every((row) => !row.isDeleted)).toBe(true)
    expect(rows.map((row) => row.id)).toContain(id())
    expect(Math.abs(new Date(syncedAt).getTime() - before)).toBeLessThan(60_000)
  })

  it("then only the rows changed since, deleted ones included", async () => {
    const { syncedAt } = await sync(list)
    // `since` reaches back 2 minutes (late commits), so to see a quiet list, ask from 2 minutes on.
    const pastOverlap = new Date(new Date(syncedAt).getTime() + 2 * 60_000).toISOString()
    expect((await sync(list, pastOverlap)).rows.map((row) => row.id)).not.toContain(id())

    // Straight in the database, with no modifiedAt: like a migration or psql.
    if (list === "customers") await db.customer.update({ where: { id: id() }, data: { isDeleted: true } })
    if (list === "suppliers") await db.supplier.update({ where: { id: id() }, data: { isDeleted: true } })
    if (list === "products") await db.product.update({ where: { id: id() }, data: { isDeleted: true } })
    const changed = await sync(list, syncedAt)
    expect(changed.rows.find((row) => row.id === id())).toMatchObject({ isDeleted: true })
    expect(new Date(changed.syncedAt).getTime()).toBeGreaterThanOrEqual(new Date(syncedAt).getTime())
    expect((await sync(list)).rows.map((row) => row.id)).not.toContain(id())
  })

  it("refuses a since that isn't a date-time", async () => {
    const res = await app.inject({ url: `/api/v1/${list}/sync`, query: { since: "yesterday" }, headers: { cookie: viewer.cookie } })
    expect(res.statusCode).toBe(400)
  })
})

describe("lean rows", () => {
  it("send what lists and pickers use, never cost or the audit fields", async () => {
    await db.product.update({ where: { id: ids.product }, data: { isDeleted: false } })
    const product = (await sync("products")).rows.find((row) => row.id === ids.product)
    expect(product).toMatchObject({ sku: `TEST-${stamp}`, price: 100, stockAvailable: 0 })
    expect(product).not.toHaveProperty("cost")
    expect(product).not.toHaveProperty("createdBy")
    const customer = (await sync("customers")).rows[0]
    expect(customer).toHaveProperty("street") // the forms show the chosen customer's address
    expect(customer).not.toHaveProperty("notes")
    expect(customer).not.toHaveProperty("vatNumber")
  })

  it("a stock change made without modifiedAt still counts as a change", async () => {
    const { syncedAt } = await sync("products")
    await db.product.update({ where: { id: ids.product }, data: { stockAvailable: 3 } })
    expect((await sync("products", syncedAt)).rows.find((row) => row.id === ids.product)).toMatchObject({ stockAvailable: 3 })
    await db.product.update({ where: { id: ids.product }, data: { stockAvailable: 0 } })
  })
})
