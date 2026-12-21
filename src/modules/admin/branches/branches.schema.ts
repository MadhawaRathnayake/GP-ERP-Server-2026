import { z } from "zod"

export const branchIdParams = z.object({ id: z.coerce.number().int().positive().max(2147483647) })

export const branch = z.object({
  id: z.number().int(),
  code: z.string().describe("Two digits, \"01\", \"02\", …: given by the server, never changes; part of every new document number"),
  name: z.string(),
  createdBy: z.string().nullable(),
  createdAt: z.date(),
  modifiedBy: z.string().nullable(),
  modifiedAt: z.date().nullable(),
  isDeleted: z.boolean(),
})

export const branchList = z.array(branch)

export const listBranchesQuery = z.object({
  includeDeleted: z.stringbool().default(false).describe("Include deleted branches"),
})

const name = z.string().trim().min(1).max(100)

// The code isn't here: the server gives it (branches.service.ts).
export const createBranchBody = z.object({ name })

export const updateBranchBody = z
  .object({
    name,
    isDeleted: z.boolean().describe("true = deleted: only a branch nobody belongs to; hidden from lists by default"),
  })
  .partial()

export type ListBranchesQuery = z.infer<typeof listBranchesQuery>
export type CreateBranchBody = z.infer<typeof createBranchBody>
export type UpdateBranchBody = z.infer<typeof updateBranchBody>
