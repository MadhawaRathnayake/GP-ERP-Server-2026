import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { App } from "#app.js"
import { db } from "#core/db.js"
import { TEST_PREFIX, cleanupTestUsers, signIn, startApp, type TestUser } from "#test/helpers.js"

let app: App
let admin: TestUser // can create, edit and delete warehouses
let plain: TestUser // no warehouse permissions
const name = (label: string) => `${TEST_PREFIX}${label}-${Date.now()}`

beforeAll(async () => {
  app = await startApp()
  admin = await signIn(app, ["WAREHOUSES.VIEW", "WAREHOUSES.CREATE", "WAREHOUSES.EDIT", "WAREHOUSES.DELETE"])
  plain = await signIn(app, ["DASHBOARD.VIEW"])
})

afterAll(async () => {
  await cleanupTestUsers()
  await db.warehouse.deleteMany({ where: { name: { startsWith: TEST_PREFIX } } })
  await app.close()
})

const create = (payload: object, cookie = admin.cookie) => app.inject({ method: "POST", url: "/api/v1/warehouses", headers: { cookie }, payload })
const update = (id: number, payload: object) => app.inject({ method: "PATCH", url: `/api/v1/warehouses/${id}`, headers: { cookie: admin.cookie }, payload })
const remove = (id: number) => app.inject({ method: "DELETE", url: `/api/v1/warehouses/${id}`, headers: { cookie: admin.cookie } })

describe("warehouses", () => {
  it("lists Main and Replacement to any signed-in user", async () => {
    const res = await app.inject({ url: "/api/v1/warehouses", headers: { cookie: plain.cookie } })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual(expect.arrayContaining([expect.objectContaining({ name: "Main" }), expect.objectContaining({ name: "Replacement" })]))
  })

  it("creates a warehouse", async () => {
    const res = await create({ name: name("a") })
    expect(res.statusCode).toBe(201)
    expect(res.json()).toMatchObject({ createdBy: admin.id, isDeleted: false, separateVerifierAndIssuer: true })
  })

  it("turns the separate verifier and issuer rule off and on", async () => {
    const created = (await create({ name: name("small"), separateVerifierAndIssuer: false })).json()
    expect(created.separateVerifierAndIssuer).toBe(false)
    expect((await update(created.id, { separateVerifierAndIssuer: true })).json().separateVerifierAndIssuer).toBe(true)
  })

  it("needs WAREHOUSES.CREATE to create", async () => {
    const res = await create({ name: name("x") }, plain.cookie)
    expect(res.statusCode).toBe(403)
  })

  it("refuses a name another warehouse has, whatever its case", async () => {
    const res = await create({ name: "MAIN" })
    expect(res.statusCode).toBe(409)
  })

  it("renames a warehouse", async () => {
    const created = (await create({ name: name("old") })).json()
    const res = await update(created.id, { name: name("new") })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ name: expect.stringContaining("new"), modifiedBy: admin.id })
  })

  it("deletes a warehouse softly, and restores it", async () => {
    const created = (await create({ name: name("empty") })).json()
    expect((await remove(created.id)).statusCode).toBe(204)
    const listed = (await app.inject({ url: "/api/v1/warehouses", headers: { cookie: admin.cookie } })).json()
    expect(listed.map((w: { id: number }) => w.id)).not.toContain(created.id)
    expect((await update(created.id, { isDeleted: false })).json().isDeleted).toBe(false)
  })

  it("404s for an unknown warehouse and 400s for a malformed id", async () => {
    expect((await app.inject({ url: "/api/v1/warehouses/2147483647", headers: { cookie: admin.cookie } })).statusCode).toBe(404)
    expect((await app.inject({ url: "/api/v1/warehouses/abc", headers: { cookie: admin.cookie } })).statusCode).toBe(400)
  })
})
