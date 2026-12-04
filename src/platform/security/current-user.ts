import { z } from "zod"
import { cache } from "#cache/cache.js"
import { db } from "#core/db.js"
import { grantsSelect, roleKeys } from "./permission-table.js"
import { permissionKeySchema } from "./permissions.js"

/** The signed-in user, as returned by /api/v1/auth/me and available as `req.user`. */
export const currentUser = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  roleId: z.string(),
  roleName: z.string(),
  branch: z.object({ id: z.number().int(), code: z.string(), name: z.string() }).describe("Where the user works; their documents get this branch"),
  isSuperAdmin: z.boolean().describe("true = the user's role is the system role (Super Admin)"),
  permissions: z.array(permissionKeySchema).describe("The permissions of the user's role. Show a screen when it has <SCREEN>.VIEW"),
})

export type CurrentUser = z.infer<typeof currentUser>

/**
 * The user behind a session, with their role's permissions; null when they're unknown or deactivated. Runs on every
 * authenticated request, so it's cached in Redis against every table it reads: deactivation, a new role or changed
 * grants apply on the user's next request.
 */
export function getCurrentUser(userId: string): Promise<CurrentUser | null> {
  const tables = ["User", "Role", "Permission", "RolePermission", "Branch"]
  return cache.remember({ tables, key: `auth:user:${userId}` }, async () => {
    const user = await db.user.findUnique({
      where: { id: userId },
      include: { role: { include: { permissions: grantsSelect } }, branch: { select: { id: true, code: true, name: true } } },
    })
    if (!user || user.isDeleted) return null
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      roleId: user.roleId,
      roleName: user.role.name,
      branch: user.branch,
      isSuperAdmin: user.role.isSystem,
      permissions: roleKeys(user.role),
    }
  })
}
