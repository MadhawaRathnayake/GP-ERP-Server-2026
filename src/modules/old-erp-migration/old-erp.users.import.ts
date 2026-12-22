import { randomBytes } from "node:crypto"
import { env } from "#config/env.js"
import { db } from "#core/db.js"
import type { Prisma } from "#generated/prisma/client.js"
import { hashPassword } from "#security/password.js"
import { grantKeys, grantsSelect } from "#security/permission-table.js"
import { day } from "./old-erp.markdown.js"
import { ROLES, SUPER_ADMIN_EMAIL, SYSTEM_BOT } from "./old-erp.users.decisions.js"
import { MAIN_BRANCH_CODE, SUPER_ADMIN, planImport, type PlannedRole, type PlannedUser, type Target } from "./old-erp.users.rules.js"
import { readUsers } from "./old-erp.users.js"

// Adds the roles and users of step 1 to the new database. It only inserts: what is there already is reported and left as
// it is. Without `apply` it only reads, in a transaction that Postgres itself keeps read-only.

const FORBIDDEN_DATABASE = "erp-db" // the first attempt's database, shared and real

type Tx = Prisma.TransactionClient
type Plan = ReturnType<typeof planImport>

async function plannedRows(dir: string) {
  const { resolved, problems } = await readUsers(dir)
  if (problems.length > 0) throw new Error(`The users record has problems, so nothing is imported:\n${problems.join("\n")}`)
  const roles: PlannedRole[] = [
    ...Object.entries(ROLES).map(([name, { description, managedBy, permissions }]) => ({ name, description, managedBy, permissions: [...new Set(permissions)] })),
    { name: SYSTEM_BOT.name, description: SYSTEM_BOT.description, managedBy: SUPER_ADMIN, permissions: [] },
  ]
  const users: PlannedUser[] = [
    ...resolved.map(({ person, since }) => ({ name: person.name, email: person.email.toLowerCase(), role: person.role, isDeleted: !person.signIn, createdAt: since })),
    // Quotation expiry and product sync find it by its email, deactivated or not.
    { name: SYSTEM_BOT.name, email: SYSTEM_BOT.email, role: SYSTEM_BOT.name, isDeleted: true, createdAt: null },
  ]
  return { roles, users }
}

/** The name of the database this transaction is in; refuses any but the expected one. */
async function checkDatabase(tx: Tx, expected: string) {
  const [row] = await tx.$queryRaw<{ name: string }[]>`SELECT current_database()::text AS name`
  if (row?.name !== expected || expected.toLowerCase() === FORBIDDEN_DATABASE) throw new Error(`Connected to ${row?.name}, not to ${expected}.`)
}

async function readTarget(tx: Tx): Promise<Target> {
  const roles = await tx.role.findMany({
    where: { isDeleted: false },
    select: { name: true, isSystem: true, parent: { select: { name: true, isSystem: true } }, permissions: grantsSelect },
  })
  const users = await tx.user.findMany({
    select: { name: true, email: true, isDeleted: true, createdAt: true, role: { select: { name: true } }, branch: { select: { code: true } } },
  })
  const permissions = await tx.permission.findMany({ select: { screenCode: true, permissionCode: true } })
  return {
    systemRoles: roles.filter((r) => r.isSystem).length,
    roles: roles
      .filter((r) => !r.isSystem)
      .map((r) => ({ name: r.name, managedBy: r.parent?.isSystem ? SUPER_ADMIN : (r.parent?.name ?? "nobody"), permissions: grantKeys(r.permissions) })),
    users: users.map(({ role, branch, ...user }) => ({ ...user, role: role.name, branchCode: branch.code })),
    permissions: permissions.map((p) => `${p.screenCode}.${p.permissionCode}`),
  }
}

/** The rows every import needs: the Super Admin who creates everything, and the Main Branch. */
async function readBase(tx: Tx) {
  const admin = await tx.user.findUnique({ where: { email: SUPER_ADMIN_EMAIL }, select: { id: true, isDeleted: true, roleId: true, role: { select: { isSystem: true } } } })
  if (!admin?.role.isSystem || admin.isDeleted) throw new Error(`${SUPER_ADMIN_EMAIL} isn't an active Super Admin.`)
  const branch = await tx.branch.findFirst({ where: { code: MAIN_BRANCH_CODE, isDeleted: false }, select: { id: true } })
  if (!branch) throw new Error(`There is no branch ${MAIN_BRANCH_CODE}.`)
  return { admin, branch }
}

/** "QUOTATIONS (VIEW, CREATE), INVOICES (VIEW)" */
function permissionsText(keys: string[]) {
  const byScreen = new Map<string, string[]>()
  for (const [screen = "", code = ""] of keys.map((key) => key.split("."))) byScreen.set(screen, [...(byScreen.get(screen) ?? []), code])
  return [...byScreen].map(([screen, codes]) => `${screen} (${codes.join(", ")})`).join(", ") || "none"
}

function printPlan(database: string, before: Target, { addRoles, addUsers, differences, problems }: Plan) {
  const active = addUsers.filter((u) => !u.isDeleted).length
  const lines = [
    `Database: ${database}`,
    `It holds ${before.roles.length + before.systemRoles} roles and ${before.users.length} users.`,
    "",
    `Roles to add: ${addRoles.length}`,
    ...addRoles.flatMap((r) => [`  ${r.name}, managed by ${r.managedBy}: ${r.permissions.length} permissions`, `    ${permissionsText(r.permissions)}`]),
    "",
    `Users to add: ${addUsers.length} (${active} active, ${addUsers.length - active} deactivated), all in branch ${MAIN_BRANCH_CODE}`,
    ...addUsers.map((u) => `  ${u.name} | ${u.email} | ${u.role} | ${u.isDeleted ? "deactivated" : "active"} | created ${u.createdAt ? day(u.createdAt) : "at the import"}`),
    "",
    `There already but different, left as it is: ${differences.length || "none"}`,
    ...differences.map((d) => `  - ${d}`),
    `Problems: ${problems.length || "none"}`,
    ...problems.map((p) => `  - ${p}`),
  ]
  console.log(lines.join("\n"))
}

async function insert(tx: Tx, plan: Plan, passwordHashes: Map<string, string>) {
  const { admin, branch } = await readBase(tx)
  const permissions = await tx.permission.findMany({ select: { id: true, screenCode: true, permissionCode: true } })
  const permissionIds = new Map(permissions.map((p) => [`${p.screenCode}.${p.permissionCode}`, p.id]))
  const roles = await tx.role.findMany({ where: { isDeleted: false, isSystem: false }, select: { id: true, name: true } })
  const roleIds = new Map(roles.map((r) => [r.name.toLowerCase(), r.id]))
  const idOf = (ids: Map<string, string>, key: string) => {
    const id = ids.get(key)
    if (!id) throw new Error(`${key} doesn't exist in the database.`)
    return id
  }

  // In the plan's order a managing role comes before the roles it manages.
  for (const { name, description, managedBy, permissions: keys } of plan.addRoles) {
    const role = await tx.role.create({
      data: {
        name,
        description,
        parentRoleId: managedBy === SUPER_ADMIN ? admin.roleId : idOf(roleIds, managedBy.toLowerCase()),
        createdBy: admin.id,
        permissions: { create: keys.map((key) => ({ permissionId: idOf(permissionIds, key) })) },
      },
      select: { id: true },
    })
    roleIds.set(name.toLowerCase(), role.id)
  }

  const added: string[] = []
  for (const { name, email, role, isDeleted, createdAt } of plan.addUsers) {
    const user = await tx.user.create({
      data: {
        name,
        email,
        passwordHash: idOf(passwordHashes, email),
        roleId: idOf(roleIds, role.toLowerCase()),
        branchId: branch.id,
        isDeleted,
        createdBy: admin.id,
        createdAt: createdAt ?? undefined,
      },
      select: { id: true },
    })
    added.push(user.id)
  }
  const byAdmin = await tx.user.count({ where: { id: { in: added }, createdBy: admin.id } })
  if (byAdmin !== plan.addUsers.length) throw new Error(`Only ${byAdmin} of ${plan.addUsers.length} users were added by the Super Admin.`)
}

/** Shows what the import adds; with `apply`, adds it. `database` is the name the connected database must have. */
export async function importUsers(dir: string, { apply, database }: { apply: boolean; database?: string }) {
  const connected = decodeURIComponent(new URL(env.DATABASE_URL).pathname.slice(1))
  if (connected.toLowerCase() === FORBIDDEN_DATABASE) throw new Error("ERP-DB is never imported into.")
  if (apply && database === undefined) throw new Error("--apply needs --database <name>.")
  if (database !== undefined && database !== connected) throw new Error(`DATABASE_URL is for ${connected}, not for ${database}.`)
  // The query log would hold the password hashes.
  if (apply && env.PRISMA_LOG_QUERIES) throw new Error("Switch PRISMA_LOG_QUERIES off first.")

  const { roles, users } = await plannedRows(dir)
  try {
    const before = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`
      await checkDatabase(tx, connected)
      await readBase(tx)
      return readTarget(tx)
    })
    const plan = planImport(roles, users, before)
    printPlan(connected, before, plan)
    if (plan.problems.length > 0) {
      process.exitCode = 1
      return
    }
    if (!apply) return console.log("\nPreview only: nothing was written.")
    if (plan.addRoles.length + plan.addUsers.length === 0) return console.log("\nNothing to add.")

    // Long random passwords nobody ever sees: the Super Admin sets each person's real one in the app.
    const passwordHashes = new Map<string, string>()
    for (const { email } of plan.addUsers) passwordHashes.set(email, await hashPassword(randomBytes(48).toString("base64url")))

    await db.$transaction(
      async (tx) => {
        await checkDatabase(tx, connected)
        const now = planImport(roles, users, await readTarget(tx))
        if (JSON.stringify(now) !== JSON.stringify(plan)) throw new Error("The database changed since the plan was made: run it again.")
        await insert(tx, plan, passwordHashes)

        // Read back: nothing of the plan may be missing or different, and nothing else added.
        const after = await readTarget(tx)
        const left = planImport(roles, users, after)
        const isComplete =
          left.addRoles.length + left.addUsers.length + left.problems.length === 0 &&
          left.differences.length === plan.differences.length &&
          after.systemRoles === before.systemRoles &&
          after.roles.length === before.roles.length + plan.addRoles.length &&
          after.users.length === before.users.length + plan.addUsers.length
        if (!isComplete) throw new Error(`The result differs from the plan, so nothing was saved: ${JSON.stringify(left)}`)
      },
      { isolationLevel: "Serializable", timeout: 60_000 },
    )
    console.log(`\nAdded and checked: ${plan.addRoles.length} roles and ${plan.addUsers.length} users in ${connected}.`)
  } finally {
    await db.$disconnect()
  }
}
