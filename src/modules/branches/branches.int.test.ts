import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { App } from "#app.js"
import { db } from "#core/db.js"
import { TEST_PREFIX, cleanupTestUsers, mainBranchId, signIn, startApp, type TestUser } from "#test/helpers.js"

let app: App
let admin: TestUser // can create, edit and delete branches
let plain: TestUser // no branch permissions
const name = (label: string) => `${TEST_PREFIX}${label}-${Date.now()}`

beforeAll(async () => {
  app = await startApp()
  admin = await signIn(app, ["BRANCHES.VIEW", "BRANCHES.CREATE", "BRANCHES.EDIT", "BRANCHES.DELETE"])
  plain = await signIn(app, ["DASHBOARD.VIEW"])
})

afterAll(async () => {
  await cleanupTestUsers()
  await db.branch.deleteMany({ where: { name: { startsWith: TEST_PREFIX } } })
  await app.close()
})

const create = (payload: object, cookie = admin.cookie) => app.inject({ method: "POST", url: "/api/v1/branches", headers: { cookie }, payload })
const update = (id: number, payload: object) => app.inject({ method: "PATCH", url: `/api/v1/branches/${id}`, headers: { cookie: admin.cookie }, payload })
const remove = (id: number) => app.inject({ method: "DELETE", url: `/api/v1/branches/${id}`, headers: { cookie: admin.cookie } })

describe("branches", () => {
  it("lists the Main Branch, 01, to any signed-in user", async () => {
    const res = await app.inject({ url: "/api/v1/branches", headers: { cookie: plain.cookie } })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toContainEqual(expect.objectContaining({ code: "01", name: "Main Branch" }))
  })

  it("gives a new branch the next code, which a request can't set", async () => {
    const first = (await create({ name: name("a") })).json()
    const second = (await create({ name: name("b"), code: "50" })).json()
    expect(first).toMatchObject({ code: expect.stringMatching(/^\d{2}$/), createdBy: admin.id, isDeleted: false })
    expect(Number(second.code)).toBe(Number(first.code) + 1)
  })

  it("needs BRANCHES.CREATE to create", async () => {
    const res = await create({ name: name("x") }, plain.cookie)
    expect(res.statusCode).toBe(403)
  })

  it("refuses a name another branch has, whatever its case", async () => {
    const res = await create({ name: "MAIN BRANCH" })
    expect(res.statusCode).toBe(409)
  })

  it("renames a branch but never changes its code", async () => {
    const created = (await create({ name: name("old") })).json()
    const res = await update(created.id, { name: name("new"), code: "77" })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ code: created.code, name: expect.stringContaining("new"), modifiedBy: admin.id })
  })

  it("deletes a branch nobody belongs to softly, and restores it", async () => {
    const created = (await create({ name: name("empty") })).json()
    expect((await remove(created.id)).statusCode).toBe(204)
    const listed = (await app.inject({ url: "/api/v1/branches", headers: { cookie: admin.cookie } })).json()
    expect(listed.map((b: { id: number }) => b.id)).not.toContain(created.id)
    expect((await update(created.id, { isDeleted: false })).json().isDeleted).toBe(false)
  })

  it("won't delete a branch users belong to", async () => {
    const res = await remove(await mainBranchId())
    expect(res.statusCode).toBe(409)
  })

  it("won't delete a branch a document was made at", async () => {
    const created = (await create({ name: name("used") })).json()
    const order = await db.salesOrder.create({ data: { orderNumber: `TEST-SO-${created.code}-${Date.now()}`, branchId: created.id } })
    try {
      const res = await remove(created.id)
      expect(res.statusCode).toBe(409)
      expect(res.json().error.message).toContain("Documents")
    } finally {
      await db.salesOrder.delete({ where: { id: order.id } })
    }
  })

  it("returns the user's branch from /auth/me", async () => {
    const res = await app.inject({ url: "/api/v1/auth/me", headers: { cookie: plain.cookie } })
    expect(res.json().branch).toEqual({ id: await mainBranchId(), code: "01", name: "Main Branch" })
  })

  it("404s for an unknown branch and 400s for a malformed id", async () => {
    expect((await app.inject({ url: "/api/v1/branches/2147483647", headers: { cookie: admin.cookie } })).statusCode).toBe(404)
    expect((await app.inject({ url: "/api/v1/branches/abc", headers: { cookie: admin.cookie } })).statusCode).toBe(400)
  })
})
