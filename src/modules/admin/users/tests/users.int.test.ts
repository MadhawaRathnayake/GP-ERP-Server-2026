import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { App } from "#app.js"
import { db } from "#core/db.js"
import { TEST_PASSWORD, TEST_PREFIX, cleanupTestUsers, createTestRole, login, mainBranchId, signIn, startApp, systemRoleId, type TestUser } from "#test/helpers.js"

let app: App
let admin: TestUser // an admin whose role is directly under Super Admin
let adminRoleId: string
let roleId: string // a role under the admin's role, for users created through the API
let branchId: number // the Main Branch
const email = (label: string) => `${TEST_PREFIX}${label}-${Date.now()}@test.local`
const ADMIN = ["USERS.VIEW", "USERS.CREATE", "USERS.EDIT"] as const

beforeAll(async () => {
  app = await startApp()
  adminRoleId = (await createTestRole([...ADMIN])).id
  admin = await signIn(app, { roleId: adminRoleId })
  roleId = (await createTestRole(["DASHBOARD.VIEW"], adminRoleId)).id
  branchId = await mainBranchId()
})

/** A signed-in user in a role the admin manages. */
const managedUser = () => signIn(app, { roleId })

afterAll(async () => {
  await cleanupTestUsers()
  await db.branch.deleteMany({ where: { name: { startsWith: TEST_PREFIX } } })
  await app.close()
})

const create = (payload: object, cookie = admin.cookie) => app.inject({ method: "POST", url: "/api/v1/users", headers: { cookie }, payload })
const update = (id: string, payload: object, cookie = admin.cookie) =>
  app.inject({ method: "PATCH", url: `/api/v1/users/${id}`, headers: { cookie }, payload })
const remove = (id: string, cookie = admin.cookie) => app.inject({ method: "DELETE", url: `/api/v1/users/${id}`, headers: { cookie } })
const get = (id: string) => app.inject({ url: `/api/v1/users/${id}`, headers: { cookie: admin.cookie } })

describe("users", () => {
  it("can be viewed with USERS.VIEW but only created with USERS.CREATE", async () => {
    const viewer = await signIn(app, ["USERS.VIEW"])
    expect((await app.inject({ url: "/api/v1/users", headers: { cookie: viewer.cookie } })).statusCode).toBe(200)
    const res = await create({ name: "X", email: email("x"), password: "password1", roleId, branchId }, viewer.cookie)
    expect(res.statusCode).toBe(403)
    expect(res.json().error.details).toEqual({ permission: "USERS.CREATE" })
  })

  it("creates a user with a USER00001-style id and audit fields", async () => {
    const res = await create({ name: "Jane Doe", email: email("Jane").toUpperCase(), password: "password1", roleId, branchId })
    expect(res.statusCode).toBe(201)
    const created = res.json()
    expect(created.id).toMatch(/^USER\d{5,}$/)
    expect(created).toMatchObject({
      name: "Jane Doe",
      roleId,
      roleName: expect.stringMatching(new RegExp(`^${TEST_PREFIX}`)),
      branchId,
      branchName: "Main Branch",
      isDeleted: false,
      canManage: true,
      createdBy: admin.id,
      modifiedBy: null,
      modifiedAt: null,
    })
    expect(created.email).toBe(created.email.toLowerCase())
    expect(created).not.toHaveProperty("passwordHash")
  })

  it("numbers users in sequence", async () => {
    const first = (await create({ name: "Seq A", email: email("a"), password: "password1", roleId, branchId })).json().id
    const second = (await create({ name: "Seq B", email: email("b"), password: "password1", roleId, branchId })).json().id
    expect(Number(second.slice(4))).toBe(Number(first.slice(4)) + 1)
  })

  it("ignores audit fields sent by the client", async () => {
    const res = await create({ name: "Sneaky", email: email("sneaky"), password: "password1", roleId, branchId, createdBy: "USER99999", id: "USER99999" })
    expect(res.statusCode).toBe(201)
    expect(res.json()).toMatchObject({ createdBy: admin.id })
    expect(res.json().id).not.toBe("USER99999")
  })

  it("creates a user who can then sign in with their role's permissions", async () => {
    const role = await createTestRole(["REPORTS.VIEW"], adminRoleId)
    const address = email("role")
    expect((await create({ name: "Role User", email: address, password: "password1", roleId: role.id, branchId })).statusCode).toBe(201)

    const cookie = await login(app, address, "password1")
    expect((await app.inject({ url: "/api/v1/auth/me", headers: { cookie } })).json().permissions).toEqual(["REPORTS.VIEW"])
  })

  it("rejects a duplicate email with a clear message", async () => {
    const address = email("dup")
    await create({ name: "First", email: address, password: "password1", roleId, branchId })
    const res = await create({ name: "Second", email: address, password: "password1", roleId, branchId })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.message).toBe("A user with this email already exists")
  })

  it("rejects an unknown role", async () => {
    const res = await create({ name: "X", email: email("norole"), password: "password1", roleId: "ROLE999999", branchId })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toBe("The selected role does not exist")
  })

  it("validates the body", async () => {
    const res = await create({ name: "", email: "nope", password: "short" })
    expect(res.statusCode).toBe(400)
    const paths = res.json().error.details.map((d: { path: string }) => d.path)
    expect(paths).toEqual(expect.arrayContaining(["/name", "/email", "/password", "/roleId", "/branchId"]))
  })

  it("records who modified a user and when", async () => {
    const user = await managedUser()
    const res = await update(user.id, { name: "Renamed" })
    expect(res.json()).toMatchObject({ name: "Renamed", modifiedBy: admin.id })
    expect(Date.now() - Date.parse(res.json().modifiedAt)).toBeLessThan(10_000)
  })

  it("updates profile and role separately", async () => {
    const user = await managedUser()
    const otherRoleId = (await createTestRole([], adminRoleId)).id
    expect((await update(user.id, { name: "Only name" })).json()).toMatchObject({ name: "Only name", roleId })
    const res = await update(user.id, { roleId: otherRoleId })
    expect(res.json()).toMatchObject({ name: "Only name", roleId: otherRoleId })
  })

  it("replaces a password: the old one stops working and the user's sessions end", async () => {
    const user = await managedUser()
    expect((await update(user.id, { password: "brand-new-password" })).statusCode).toBe(200)

    expect((await app.inject({ url: "/api/v1/auth/me", headers: { cookie: user.cookie } })).statusCode).toBe(401)
    expect((await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email: user.email, password: TEST_PASSWORD } })).statusCode).toBe(401)
    await expect(login(app, user.email, "brand-new-password")).resolves.toBeTruthy()
  })

  it("keeps an admin signed in when they replace their own password", async () => {
    const self = await signIn(app, { roleId: adminRoleId })
    expect((await update(self.id, { password: "my-new-password" }, self.cookie)).statusCode).toBe(200)
    expect((await app.inject({ url: "/api/v1/auth/me", headers: { cookie: self.cookie } })).statusCode).toBe(200)
  })

  it("deletes softly: the row stays with isDeleted true, the user is signed out and hidden from the list", async () => {
    const user = await managedUser()
    expect((await remove(user.id)).statusCode).toBe(204)

    expect((await get(user.id)).json()).toMatchObject({ id: user.id, isDeleted: true, modifiedBy: admin.id })
    expect((await app.inject({ url: "/api/v1/auth/me", headers: { cookie: user.cookie } })).statusCode).toBe(401)
    expect((await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email: user.email, password: TEST_PASSWORD } })).statusCode).toBe(401)

    const ids = (cookie: string, query = "") =>
      app.inject({ url: `/api/v1/users${query}`, headers: { cookie } }).then((r) => r.json().map((u: { id: string }) => u.id))
    expect(await ids(admin.cookie)).not.toContain(user.id)
    expect(await ids(admin.cookie, "?includeDeleted=true")).toContain(user.id)
  })

  it("restores a deleted user", async () => {
    const user = await managedUser()
    await remove(user.id)
    expect((await update(user.id, { isDeleted: false })).json().isDeleted).toBe(false)
    await expect(login(app, user.email, TEST_PASSWORD)).resolves.toBeTruthy()
  })

  it("puts a user only in a branch that isn't deleted", async () => {
    const last = await db.branch.findFirst({ orderBy: { code: "desc" }, select: { code: true } })
    const code = String(Number(last?.code ?? 0) + 1).padStart(2, "0")
    const closed = await db.branch.create({ data: { code, name: `${TEST_PREFIX}closed-${Date.now()}`, isDeleted: true } })
    const user = await managedUser()
    const refused = [
      await create({ name: "X", email: email("closed"), password: "password1", roleId, branchId: closed.id }),
      await update(user.id, { branchId: closed.id }),
      await update(user.id, { branchId: 2147483647 }),
    ]
    for (const res of refused) {
      expect(res.statusCode).toBe(400)
      expect(res.json().error.message).toBe("The selected branch does not exist or is deleted")
    }
  })

  it("lets users change their own name, email and password, not their own role, branch or status", async () => {
    const self = await signIn(app, { roleId: adminRoleId })
    expect((await update(self.id, { name: "Me" }, self.cookie)).json()).toMatchObject({ name: "Me", canManage: false })
    for (const change of [{ isDeleted: true }, { roleId }, { branchId }]) {
      const res = await update(self.id, change, self.cookie)
      expect(res.statusCode).toBe(403)
      expect(res.json().error.code).toBe("OWN_ACCOUNT")
    }
    expect((await remove(self.id, self.cookie)).json().error.code).toBe("OWN_ACCOUNT")
  })

  it("manages only the users in the roles below the admin's own role", async () => {
    const peer = await signIn(app, { roleId: adminRoleId }) // same role as the admin
    const outsider = await signIn(app, ["DASHBOARD.VIEW"]) // a role directly under Super Admin
    expect((await get(outsider.id)).json().canManage).toBe(false)
    for (const id of [peer.id, outsider.id]) {
      const res = await update(id, { name: "X" })
      expect(res.statusCode).toBe(403)
      expect(res.json().error.code).toBe("OUTSIDE_BRANCH")
    }
    // Nor give anyone a role outside the branch, or create a user in one.
    const user = await managedUser()
    expect((await update(user.id, { roleId: outsider.roleId })).json().error.code).toBe("OUTSIDE_BRANCH")
    const created = await create({ name: "X", email: email("out"), password: "password1", roleId: adminRoleId, branchId })
    expect(created.json().error.code).toBe("OUTSIDE_BRANCH")
  })

  it("never gives a user the Super Admin role, and leaves the Super Admin's account to the Super Admin", async () => {
    const systemId = await systemRoleId()
    const superAdmin = await signIn(app, { roleId: systemId })
    const user = await managedUser()
    const refused = [
      await create({ name: "X", email: email("sys"), password: "password1", roleId: systemId, branchId }, superAdmin.cookie),
      await update(user.id, { roleId: systemId }, superAdmin.cookie),
    ]
    for (const res of refused) expect(res.json().error.code).toBe("SYSTEM_ROLE")
    // A second system-role user stands in for the one Super Admin's account here.
    const other = await signIn(app, { roleId: systemId })
    expect((await update(other.id, { name: "X" }, superAdmin.cookie)).json().error.code).toBe("SUPER_ADMIN_USER")
    expect((await update(superAdmin.id, { name: "Super" }, superAdmin.cookie)).statusCode).toBe(200)
    // The Super Admin manages every other user.
    expect((await update(user.id, { name: "Managed" }, superAdmin.cookie)).statusCode).toBe(200)
  })

  it("validates the id format and 404s for an unknown user", async () => {
    expect((await get("42")).statusCode).toBe(400)
    expect((await update("USER99999999", { name: "X" })).statusCode).toBe(404)
  })

  it("never stores the plain password", async () => {
    const address = email("hash")
    await create({ name: "Hash Check", email: address, password: "password1", roleId, branchId })
    const row = await db.user.findUniqueOrThrow({ where: { email: address }, omit: { passwordHash: false } })
    expect(row.passwordHash).toMatch(/^scrypt\$/)
  })
})
