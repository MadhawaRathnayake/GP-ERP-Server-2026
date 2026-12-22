import { randomUUID } from "node:crypto"
import { buildApp, type App } from "#app.js"
import { db } from "#core/db.js"
import { hashPassword } from "#security/password.js"
import type { PermissionKey } from "#security/permissions.js"
import { toGrantRows } from "#security/permission-table.js"
import { reserveUserId } from "#modules/admin/users/users.service.js"
import { dbEvents } from "#cache/db-events.plugin.js"

// Shared setup for integration tests (*.int.test.ts): real app, real Postgres + Redis from .env.

export const TEST_PREFIX = "test-"
export const TEST_PASSWORD = "test-password"

export interface TestUser {
  id: string
  email: string
  roleId: string
  /** Value for the `cookie` request header */
  cookie: string
}

export async function startApp(): Promise<App> {
  const app = await buildApp()
  await app.ready()
  return app
}

/** Main, the first warehouse (migration 20261204160000_warehouses), where tests keep their stock. */
export async function mainWarehouseId() {
  return (await db.warehouse.findFirstOrThrow({ orderBy: { id: "asc" }, select: { id: true } })).id
}

/** Replacement, the second warehouse of that migration: empty in tests, so goods picked there are refused. */
export async function replacementWarehouseId() {
  return (await db.warehouse.findFirstOrThrow({ where: { name: "Replacement" }, select: { id: true } })).id
}

/**
 * Gives a test product `quantity` in stock: on hand in Main and available, as the move to warehouses set every product's
 * stock (nothing committed). Use it instead of writing the stock columns, so the figures add up (GET /stock/check).
 */
export async function putStockInMain(productId: string, quantity: number) {
  const warehouseId = await mainWarehouseId()
  // On hand first, as the stock module writes it: the product's update sends the live stock event, which reads it.
  await db.$transaction([
    db.stockLevel.upsert({
      where: { productId_warehouseId: { productId, warehouseId } },
      create: { productId, warehouseId, onHand: quantity },
      update: { onHand: quantity },
    }),
    db.product.update({ where: { id: productId }, data: { stockAvailable: quantity, stockCommitted: 0 } }),
  ])
}

/** The id of branch 01, the Main Branch, which the branches migration creates. Test users work there. */
export async function mainBranchId() {
  return (await db.branch.findUniqueOrThrow({ where: { code: "01" }, select: { id: true } })).id
}

/** The id of the system role (Super Admin), which `npm run db:seed` creates. */
export async function systemRoleId() {
  return (await db.role.findFirstOrThrow({ where: { isSystem: true }, select: { id: true } })).id
}

/**
 * Creates a role for tests (cleaned up by cleanupTestUsers), managed by `parentRoleId` (default: directly under Super
 * Admin, so only the Super Admin manages it).
 */
export async function createTestRole(permissions: PermissionKey[], parentRoleId?: string) {
  return db.role.create({
    data: {
      name: `${TEST_PREFIX}${randomUUID().slice(0, 8)}`,
      parentRoleId: parentRoleId ?? (await systemRoleId()),
      permissions: { create: await toGrantRows(permissions) },
    },
  })
}

/**
 * Creates an active user (their own creator) and signs them in. Pass permissions to give them a new role with exactly
 * those, or `{ roleId }` to give them an existing role.
 */
export async function signIn(app: App, access: PermissionKey[] | { roleId: string }): Promise<TestUser> {
  const roleId = Array.isArray(access) ? (await createTestRole(access)).id : access.roleId
  const branchId = await mainBranchId()
  const id = await reserveUserId()
  const email = `${TEST_PREFIX}${randomUUID().slice(0, 8)}@test.local`
  await db.user.create({
    data: {
      id,
      createdBy: id,
      name: "Test user",
      email,
      passwordHash: await hashPassword(TEST_PASSWORD),
      roleId,
      branchId,
    },
  })
  return { id, email, roleId, cookie: await login(app, email, TEST_PASSWORD) }
}

/** Signs in and returns the cookie header value; throws if the login fails. */
export async function login(app: App, email: string, password: string): Promise<string> {
  const res = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email, password } })
  if (res.statusCode !== 200) throw new Error(`test sign-in failed: ${res.body}`)
  const cookie = res.cookies[0]!
  return `${cookie.name}=${cookie.value}`
}

/**
 * Removes users and roles created by tests: users first (one statement, so users who created each other go together),
 * then the roles, lowest first (a role can't go while a role below it exists).
 */
export async function cleanupTestUsers() {
  await db.user.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } })
  for (;;) {
    const { count } = await db.role.deleteMany({ where: { name: { startsWith: TEST_PREFIX }, children: { none: {} } } })
    if (count === 0) break
  }
}

/** Resolves once db-events has invalidated the cache for `table` (writes reach the cache via Postgres NOTIFY). */
export function waitForChange(table: string): Promise<void> {
  return new Promise((resolve) => {
    const onChange = (changed: string) => {
      if (changed !== table) return
      dbEvents.off("change", onChange)
      resolve()
    }
    dbEvents.on("change", onChange)
  })
}

/**
 * Remembers a user dropdown's saved row (Admin → Dropdowns) so a test can change it; call the returned function in
 * afterAll to put it back exactly, or remove it if it wasn't saved before.
 */
export async function keepUserDropdown(code: string): Promise<() => Promise<void>> {
  const saved = await db.userDropdown.findUnique({ where: { id: code }, include: { users: true, roles: true } })
  return async () => {
    if (!saved) {
      await db.userDropdown.deleteMany({ where: { id: code } }) // its picks go with it (cascade)
      return
    }
    const { users, roles, ...row } = saved
    await db.$transaction([
      db.userDropdown.update({ where: { id: code }, data: row }),
      db.userDropdownUser.deleteMany({ where: { dropdownId: code } }),
      db.userDropdownUser.createMany({ data: users }),
      db.userDropdownRole.deleteMany({ where: { dropdownId: code } }),
      db.userDropdownRole.createMany({ data: roles }),
    ])
  }
}

/** Sets an approval rule for the test; the returned function puts it back as it was (or removes the row this made). */
export async function keepApprovalRule(screen: string, isRequired: boolean): Promise<() => Promise<void>> {
  const saved = await db.approvalRule.findUnique({ where: { id: screen } })
  await db.approvalRule.upsert({ where: { id: screen }, create: { id: screen, isRequired }, update: { isRequired } })
  return async () => {
    if (saved) await db.approvalRule.update({ where: { id: screen }, data: saved })
    else await db.approvalRule.deleteMany({ where: { id: screen } })
  }
}

/** Makes a user dropdown offer exactly these users (source = users). Pair it with keepUserDropdown. */
export async function pickDropdownUsers(code: string, userIds: string[]) {
  await db.$transaction([
    db.userDropdown.upsert({ where: { id: code }, create: { id: code, source: "users" }, update: { source: "users" } }),
    db.userDropdownUser.deleteMany({ where: { dropdownId: code } }),
    db.userDropdownUser.createMany({ data: userIds.map((userId) => ({ dropdownId: code, userId })) }),
  ])
}
