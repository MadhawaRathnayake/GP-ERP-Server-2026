import { z } from "zod"

export const warehouseIdParams = z.object({ id: z.coerce.number().int().positive().max(2147483647) })

/** The warehouse a worker picks where goods are handled (GRN deliveries and serials, invoice scans, delivery notes, adjustments). */
export const pickedWarehouseId = z.number().int().positive().max(2147483647).describe("A warehouse that isn't deleted (GET /warehouses)")

export const warehouse = z.object({
  id: z.number().int(),
  name: z.string(),
  separateVerifierAndIssuer: z.boolean().describe("A delivery note issued from here needs an item issuer who isn't its item verifier"),
  createdBy: z.string().nullable(),
  createdAt: z.date(),
  modifiedBy: z.string().nullable(),
  modifiedAt: z.date().nullable(),
  isDeleted: z.boolean(),
})

export const warehouseList = z.array(warehouse)

export const listWarehousesQuery = z.object({
  includeDeleted: z.stringbool().default(false).describe("Include deleted warehouses"),
})

const name = z.string().trim().min(1).max(100)

const separateVerifierAndIssuer = z
  .boolean()
  .describe("A delivery note issued from here needs an item issuer who isn't its item verifier; false lets one person do both")

export const createWarehouseBody = z.object({ name, separateVerifierAndIssuer: separateVerifierAndIssuer.default(true) })

export const updateWarehouseBody = z
  .object({
    name,
    separateVerifierAndIssuer,
    isDeleted: z.boolean().describe("true = deleted: hidden from lists and pickers by default; false restores it"),
  })
  .partial()

export type ListWarehousesQuery = z.infer<typeof listWarehousesQuery>
export type CreateWarehouseBody = z.infer<typeof createWarehouseBody>
export type UpdateWarehouseBody = z.infer<typeof updateWarehouseBody>
