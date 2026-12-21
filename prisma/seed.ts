// `npm run db:seed` — safe to re-run: existing rows are left as they are.
// Creates only what's needed to sign in: the Super Admin role (every permission) and the first admin user.
// Everything else (more roles, users, products, …) is created through the app.
import { db } from "#core/db.js"
import { hashPassword } from "#security/password.js"
import { PERMISSION_DEFINITIONS } from "#security/permissions.js"
import { syncPermissions, toGrantRows } from "#security/permission-table.js"
import { reserveUserId } from "#modules/admin/users/users.service.js"

const SUPER_ADMIN_ROLE = "Super Admin"
const MAIN_BRANCH_CODE = "01"

// PLACEHOLDER: first admin login. Set SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD in .env; change the password after first sign-in.
const adminEmail = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase()
const adminPassword = process.env.SEED_ADMIN_PASSWORD
if (!adminEmail || !adminPassword) {
  console.error("Set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD in .env before seeding.")
  process.exit(1)
}

// The role's grants point at Permission rows, which the server also syncs at boot.
await syncPermissions()
// There is one system role (index "Role_one_system_key").
const role =
  (await db.role.findFirst({ where: { isSystem: true } })) ??
  (await db.role.create({
    data: {
      name: SUPER_ADMIN_ROLE,
      description: "Full access to every module and setting.",
      isSystem: true, // has every permission in code, including ones added later
      permissions: { create: await toGrantRows(PERMISSION_DEFINITIONS.map((p) => p.key)) },
    },
  }))

// The first user has nobody to be created by, so they are their own creator. They work at the Main Branch, which the
// branches migration creates.
if (!(await db.user.findUnique({ where: { email: adminEmail } }))) {
  const id = await reserveUserId()
  const branch = await db.branch.findUniqueOrThrow({ where: { code: MAIN_BRANCH_CODE } })
  await db.user.create({
    data: {
      id,
      createdBy: id,
      name: "Administrator",
      email: adminEmail,
      passwordHash: await hashPassword(adminPassword),
      roleId: role.id,
      branchId: branch.id,
    },
  })
}

console.log(`Seeded the ${SUPER_ADMIN_ROLE} role and admin ${adminEmail}`)
await db.$disconnect()
