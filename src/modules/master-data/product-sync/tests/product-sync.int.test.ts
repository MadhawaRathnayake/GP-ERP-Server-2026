import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { App } from "#app.js"
import type { Prisma } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { putStockInMain, signIn, startApp, type TestUser } from "#test/helpers.js"
import type { FieldChange } from "../product-sync.rules.compare.js"
import { SyncChangeBlockedError, SyncChangeClosedError } from "../product-sync.errors.js"
import type { SyncValues } from "../product-sync.row.js"
import { changesDueForAutoSync, syncChange } from "../product-sync.service.sync.js"
import type { Warning } from "../product-sync.rules.warnings.js"

// The database is the real one, so these tests never read Contentful, never check it, never run Sync all or the
// automatic sync (they would touch every real product and change). They insert their own changes for TSTSYNC… SKUs and
// never change a row afterwards except through the code under test. The real server syncs any pending change after 24
// hours, so a change is inserted pending only when a test syncs it, when a warning blocks it, or with an `error`
// (which keeps it from being synced automatically).

let app: App
let user: TestUser // can view, check and sync
let viewer: TestUser // can only view
const stamp = String(Date.now()).slice(-7)
const sku = (letter: string) => `TSTSYNC${letter}${stamp}` // 15 capital letters and digits, as every new SKU
const entryId = (letter: string) => `test-entry-${letter}-${stamp}`
const DAY_AND_HOUR_AGO = () => new Date(Date.now() - 25 * 60 * 60 * 1000)

const warning = (code: string, blocking = false): Warning => ({ code, message: `Test warning ${code}`, blocking })

function values(letter: string, title: string): SyncValues {
  return {
    sku: sku(letter),
    title,
    description: null,
    category: null,
    manufacturer: null,
    countryOfOrigin: null,
    imageUrl: null,
    documentUrl: null,
    isDeleted: false,
    brand: null,
    modelNumber: null,
    warrantyText: null,
    forSale: true,
    discontinued: false,
    contentfulEntryId: entryId(letter),
    contentfulReplacementEntryId: null,
    // Older than any real entry: a check reads Contentful from the newest Product.cmsUpdatedAt, which test products
    // must never move.
    cmsUpdatedAt: "2000-01-01T00:00:00.000Z",
  }
}

type NewChange = {
  letter: string
  kind: "create" | "update" | "delete"
  changes: FieldChange[]
  title?: string
  warnings?: Warning[]
  productId?: string
  status?: "pending" | "superseded"
  error?: string
  createdAt?: Date
}

function insertChange({ letter, title = `Sync test ${letter}`, warnings = [], createdAt = new Date(), ...change }: NewChange) {
  const json = (value: unknown) => value as Prisma.InputJsonValue
  return db.productSync.create({
    data: {
      ...change,
      sku: sku(letter),
      contentfulEntryId: entryId(letter),
      changes: json(change.changes),
      // The product as Contentful has it: what syncing writes.
      values: json({ ...values(letter, title), ...Object.fromEntries(change.changes.map((c) => [c.field, c.cms])) }),
      warnings: json(warnings),
      createdAt,
    },
  })
}

const insertCreateChange = (letter: string) =>
  insertChange({ letter, kind: "create", changes: [{ field: "title", erp: null, cms: `Sync test ${letter}` }], warnings: [warning("NEW_PRODUCT")] })

const syncRoute = (id: number, cookie: string) => app.inject({ method: "POST", url: `/api/v1/product-sync/changes/${id}/sync`, headers: { cookie } })

beforeAll(async () => {
  app = await startApp()
  user = await signIn(app, ["PRODUCT_SYNC.VIEW", "PRODUCT_SYNC.CHECK", "PRODUCT_SYNC.SYNC"])
  viewer = await signIn(app, ["PRODUCT_SYNC.VIEW"])
})

afterAll(async () => {
  // Closes this run's changes still pending (blocked, or failed), so nobody syncs them: status only. The TSTSYNC
  // products, and C's 1 unit of stock, stay.
  await db.productSync.updateMany({
    where: { status: "pending", AND: [{ sku: { startsWith: "TSTSYNC" } }, { sku: { endsWith: stamp } }] },
    data: { status: "superseded", modifiedAt: new Date() },
  })
  await app.close()
})

describe("product sync", () => {
  it("creates the product from a create change, linked to its Contentful entry", async () => {
    const change = await insertCreateChange("A")
    const res = await syncRoute(change.id, user.cookie)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ status: "synced", modifiedBy: user.id })

    const product = await db.product.findUniqueOrThrow({ where: { sku: sku("A") } })
    expect(product).toMatchObject({ title: "Sync test A", contentfulEntryId: entryId("A"), createdBy: user.id })
    expect(product.cmsUpdatedAt?.toISOString()).toBe("2000-01-01T00:00:00.000Z")
    expect(res.json().productId).toBe(product.id)
  })

  it("updates only the listed fields, and isn't due before 24 hours", async () => {
    const product = await db.product.findUniqueOrThrow({ where: { sku: sku("A") } })
    const change = await insertChange({
      letter: "A",
      kind: "update",
      productId: product.id,
      title: "Sync test A renamed",
      changes: [
        { field: "title", erp: "Sync test A", cms: "Sync test A renamed" },
        { field: "brand", erp: null, cms: "Test brand" },
      ],
    })
    expect(await changesDueForAutoSync()).not.toContain(change.id)

    await syncChange(change.id, null)
    const after = await db.product.findUniqueOrThrow({ where: { id: product.id } })
    expect(after).toMatchObject({ title: "Sync test A renamed", brand: "Test brand", description: product.description, price: product.price })
  })

  it("shows a product's history from Contentful by SKU", async () => {
    const res = await app.inject({ url: `/api/v1/product-sync/changes?sku=${sku("A")}`, headers: { cookie: viewer.cookie } })
    expect(res.statusCode).toBe(200)
    expect(res.json().data.map((c: { status: string }) => c.status)).toEqual(["autoSynced", "synced"])
  })

  it("refuses a change a warning blocks, and never syncs it automatically", async () => {
    const change = await insertChange({
      letter: "B",
      kind: "create",
      changes: [{ field: "title", erp: null, cms: "Sync test B" }],
      warnings: [warning("SKU_CHANGED", true)],
      createdAt: DAY_AND_HOUR_AGO(),
    })
    expect(await changesDueForAutoSync()).not.toContain(change.id)
    await expect(syncChange(change.id, null)).rejects.toBeInstanceOf(SyncChangeBlockedError)
    expect((await syncRoute(change.id, user.cookie)).json()).toMatchObject({ error: { code: "SYNC_CHANGE_BLOCKED" } })
  })

  it("syncs a change found over 24 hours ago automatically", async () => {
    const created = await syncRoute((await insertCreateChange("C")).id, user.cookie)
    const old = await insertChange({
      letter: "C",
      kind: "update",
      productId: created.json().productId,
      changes: [{ field: "title", erp: "Sync test C", cms: "Sync test C renamed" }],
      createdAt: DAY_AND_HOUR_AGO(),
    })
    expect(await changesDueForAutoSync()).toContain(old.id)
    expect((await syncChange(old.id, null)).status).toBe("autoSynced")
  })

  it("refuses to delete a product that holds stock", async () => {
    const product = await db.product.findUniqueOrThrow({ where: { sku: sku("C") } })
    await putStockInMain(product.id, 1)
    const change = await insertChange({
      letter: "C",
      kind: "delete",
      productId: product.id,
      changes: [{ field: "isDeleted", erp: false, cms: true }],
      warnings: [warning("DELETED"), warning("HAS_STOCK")],
      error: "Inserted by a test",
    })
    const res = await syncRoute(change.id, user.cookie)
    expect(res.statusCode).toBe(409)
    expect(res.json()).toMatchObject({ error: { code: "PRODUCT_HAS_STOCK" } })
  })

  it("refuses a change that isn't pending", async () => {
    const change = await insertChange({ letter: "D", kind: "create", changes: [], status: "superseded" })
    await expect(syncChange(change.id, null)).rejects.toBeInstanceOf(SyncChangeClosedError)
    expect((await syncRoute(change.id, user.cookie)).json()).toMatchObject({ error: { code: "SYNC_CHANGE_CLOSED" } })
  })

  it("lets only PRODUCT_SYNC.SYNC sync and PRODUCT_SYNC.CHECK check", async () => {
    const change = await insertChange({ letter: "E", kind: "create", changes: [], status: "superseded" })
    expect((await syncRoute(change.id, viewer.cookie)).statusCode).toBe(403)
    expect((await app.inject({ method: "POST", url: "/api/v1/product-sync/changes/sync-all", headers: { cookie: viewer.cookie } })).statusCode).toBe(403)
    expect((await app.inject({ method: "POST", url: "/api/v1/product-sync/check", payload: {}, headers: { cookie: viewer.cookie } })).statusCode).toBe(403)
    expect((await app.inject({ url: "/api/v1/product-sync/summary", headers: { cookie: viewer.cookie } })).statusCode).toBe(200)
  })
})
