import { db } from "#core/db.js"
import { ConflictError, NotFoundError } from "#http/errors.js"
import type { Actor } from "#security/auth.plugin.js"
import type { CreateBranchBody, ListBranchesQuery, UpdateBranchBody } from "./branches.schema.js"

const LAST_CODE = 99 // codes are two digits

export function listBranches({ includeDeleted }: ListBranchesQuery) {
  return db.branch.findMany({ where: includeDeleted ? {} : { isDeleted: false }, orderBy: { code: "asc" } })
}

export async function getBranch(id: number) {
  const branch = await db.branch.findUnique({ where: { id } })
  if (!branch) throw new NotFoundError("Branch", String(id))
  return branch
}

// Two branches created at the same moment would get the same code: the second fails on the unique code (409).
export async function createBranch({ name }: CreateBranchBody, actor: Actor) {
  await assertNameFree(name)
  return db.branch.create({ data: { code: await nextCode(), name, createdBy: actor.id } })
}

// Unknown id → Prisma P2025 → 404 (platform/http/error-handler.plugin.ts). The code can't be changed.
export async function updateBranch(id: number, data: UpdateBranchBody, actor: Actor) {
  if (data.name !== undefined) await assertNameFree(data.name, id)
  if (data.isDeleted === true) await assertUnused(id)
  return db.branch.update({ where: { id }, data: { ...data, modifiedBy: actor.id, modifiedAt: new Date() } })
}

/** Branches are never deleted: one nobody belongs to is deactivated. `PATCH { isDeleted: false }` restores it. */
export async function deleteBranch(id: number, actor: Actor) {
  await updateBranch(id, { isDeleted: true }, actor)
}

/** The next code after the highest ever given (deleted branches included), so a code is never given twice. */
async function nextCode() {
  const last = await db.branch.findFirst({ orderBy: { code: "desc" }, select: { code: true } })
  const next = Number(last?.code ?? 0) + 1
  if (next > LAST_CODE) throw new ConflictError(`All ${LAST_CODE} branch codes are used`)
  return String(next).padStart(2, "0")
}

/** Names are unique whatever their case, so "main branch" can't sit next to "Main Branch". */
async function assertNameFree(name: string, exceptId?: number) {
  const other = await db.branch.findFirst({
    where: { name: { equals: name, mode: "insensitive" }, ...(exceptId !== undefined && { id: { not: exceptId } }) },
    select: { isDeleted: true },
  })
  if (other) throw new ConflictError(`A branch named "${name}" already exists${other.isDeleted ? " (deleted; restore it instead)" : ""}`)
}

/**
 * A branch can be deleted only when no user (deactivated ones included) belongs to it and no document was made there:
 * documents keep their branch for good, and show its name.
 */
async function assertUnused(id: number) {
  const users = await db.user.count({ where: { branchId: id } })
  if (users > 0) throw new ConflictError(`${users} user(s) belong to this branch; move them to another branch first`)
  const where = { branchId: id }
  const select = { id: true } as const
  const documents = await Promise.all([
    db.salesOrder.findFirst({ where, select }),
    db.quotation.findFirst({ where, select }),
    db.invoice.findFirst({ where, select }),
    db.deliveryNote.findFirst({ where, select }),
    db.internalRequisition.findFirst({ where, select }),
    db.purchaseOrder.findFirst({ where, select }),
    db.goodsReceivedNote.findFirst({ where, select }),
  ])
  if (documents.some(Boolean)) throw new ConflictError("Documents were made at this branch, so it can't be deleted")
}
