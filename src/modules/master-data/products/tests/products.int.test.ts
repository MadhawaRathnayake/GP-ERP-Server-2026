import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { App } from "#app.js"
import { db } from "#core/db.js"
import { cleanupTestUsers, keepApprovalRule, mainWarehouseId, putStockInMain, signIn, startApp, waitForChange, type TestUser } from "#test/helpers.js"

let app: App
let user: TestUser // can view, create, edit and delete products, and adjust their stock
let outsider: TestUser // signed in, no product permissions
let categoryId: string
let restoreAdjustmentRule: () => Promise<void>
const sku = `TEST-${Date.now()}`

beforeAll(async () => {
  app = await startApp()
  user = await signIn(app, ["PRODUCTS.VIEW", "PRODUCTS.CREATE", "PRODUCTS.EDIT", "PRODUCTS.DELETE", "PRODUCTS.ADJUST_STOCK"])
  outsider = await signIn(app, ["DASHBOARD.VIEW"])
  categoryId = (await db.category.create({ data: { name: `TEST-${Date.now()}` } })).id
  restoreAdjustmentRule = await keepApprovalRule("STOCK_ADJUSTMENTS", false)
})

afterAll(async () => {
  await restoreAdjustmentRule()
  const testProduct = { product: { sku: { startsWith: "TEST-" } } }
  await db.stockAdjustment.deleteMany({ where: testProduct })
  await db.priceMovement.deleteMany({ where: testProduct })
  await db.costMovement.deleteMany({ where: testProduct })
  await db.stockMovement.deleteMany({ where: testProduct })
  await db.stockLevel.deleteMany({ where: testProduct })
  await db.product.deleteMany({ where: { sku: { startsWith: "TEST-" } } })
  await db.category.deleteMany({ where: { name: { startsWith: "TEST-" } } })
  await cleanupTestUsers()
  await app.close()
})

const setAdjustmentApproval = (isRequired: boolean) =>
  db.approvalRule.upsert({ where: { id: "STOCK_ADJUSTMENTS" }, create: { id: "STOCK_ADJUSTMENTS", isRequired }, update: { isRequired } })

describe("products", () => {
  let id: string

  it("requires a session", async () => {
    const res = await app.inject({ url: "/api/v1/products" })
    expect(res.statusCode).toBe(401)
    expect(res.json().error.code).toBe("UNAUTHENTICATED")
  })

  it("requires PRODUCTS.VIEW", async () => {
    const res = await app.inject({ url: "/api/v1/products", headers: { cookie: outsider.cookie } })
    expect(res.statusCode).toBe(403)
    expect(res.json().error.details).toEqual({ permission: "PRODUCTS.VIEW" })
  })

  it("creates a product with a PROD id, no stock, and records its opening price and cost", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/products",
      headers: { cookie: user.cookie },
      payload: { sku, title: "Test item", categoryId, warrantyMonths: 12, trackingType: "quantity", price: 10.5, cost: 7, stockAvailable: 5, additionalInfo: "Black" },
    })
    expect(res.statusCode).toBe(201)
    expect(res.json()).toMatchObject({ sku, description: null, price: 10.5, cost: 7, stockAvailable: 0, additionalInfo: "Black", createdBy: user.id })
    expect(res.json().id).toMatch(/^PROD\d{6,}$/)
    id = res.json().id

    const price = await db.priceMovement.findMany({ where: { productId: id } })
    expect(price.map((m) => [m.previousPrice, m.price.toNumber()])).toEqual([[null, 10.5]])
    expect(await db.costMovement.count({ where: { productId: id } })).toBe(1)
    expect(await db.stockMovement.count({ where: { productId: id } })).toBe(0)
  })

  it("records a movement for each changed price or cost, none for unchanged ones, and ignores stock", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/products/${id}`,
      headers: { cookie: user.cookie },
      payload: { price: 12, cost: 7, stockAvailable: 3 },
    })
    expect(res.json()).toMatchObject({ price: 12, cost: 7, stockAvailable: 0 })

    const price = await db.priceMovement.findMany({ where: { productId: id }, orderBy: { id: "asc" } })
    expect(price.map((m) => [m.previousPrice?.toNumber() ?? null, m.price.toNumber()])).toEqual([[null, 10.5], [10.5, 12]])
    expect(await db.costMovement.count({ where: { productId: id } })).toBe(1)
    expect(await db.stockMovement.count({ where: { productId: id } })).toBe(0)
  })

  describe("stock adjustments", () => {
    const adjust = async (productId: string, payload: object, who = user) =>
      app.inject({
        method: "POST",
        url: `/api/v1/products/${productId}/stock-adjustments`,
        headers: { cookie: who.cookie },
        payload: { warehouseId: await mainWarehouseId(), ...payload },
      })

    it("require PRODUCTS.ADJUST_STOCK", async () => {
      const editor = await signIn(app, ["PRODUCTS.VIEW", "PRODUCTS.EDIT"])
      const res = await adjust(id, { quantity: 1, reason: "Count" }, editor)
      expect(res.statusCode).toBe(403)
      expect(res.json().error.details).toEqual({ permission: "PRODUCTS.ADJUST_STOCK" })
    })

    it("add and take stock, each recorded with its reason", async () => {
      expect((await adjust(id, { quantity: 5, reason: "Opening count" })).json().product).toMatchObject({ stockAvailable: 5, modifiedBy: user.id })
      expect((await adjust(id, { quantity: -2, reason: "Damaged" })).json().product).toMatchObject({ stockAvailable: 3 })
      const stock = await db.stockMovement.findMany({ where: { productId: id }, orderBy: { id: "asc" } })
      expect(stock.map((m) => [m.quantity, m.balanceAfter, m.remarks, m.reference, m.createdBy])).toEqual([
        [5, 5, "Opening count", null, user.id],
        [-2, 3, "Damaged", null, user.id],
      ])
    })

    it("refuse to go below 0", async () => {
      const res = await adjust(id, { quantity: -4, reason: "Count" })
      expect(res.statusCode).toBe(409)
      expect(res.json().error).toMatchObject({
        code: "NOT_ENOUGH_STOCK",
        details: { shortfalls: expect.arrayContaining([expect.objectContaining({ figure: "available", has: 3, needed: 4 })]) },
      })
    })

    it("refuse a warehouse that doesn't exist", async () => {
      const res = await adjust(id, { warehouseId: 2147483647, quantity: 1, reason: "Count" })
      expect(res.statusCode).toBe(400)
      expect(res.json().error.message).toMatch(/Warehouse 2147483647 doesn't exist/)
    })

    it("refuse units for a quantity-tracked product", async () => {
      const res = await adjust(id, { reason: "Count", add: [{ serialNumber: `TEST-SN-${Date.now()}` }] })
      expect(res.statusCode).toBe(409)
      expect(res.json().error.code).toBe("TRACKING_MISMATCH")
    })

    it("let the tracking type change while the product has stock", async () => {
      const toSerial = await app.inject({ method: "PATCH", url: `/api/v1/products/${id}`, headers: { cookie: user.cookie }, payload: { trackingType: "serial" } })
      expect(toSerial.json()).toMatchObject({ trackingType: "serial", stockAvailable: 3 })
      const back = await app.inject({ method: "PATCH", url: `/api/v1/products/${id}`, headers: { cookie: user.cookie }, payload: { trackingType: "quantity" } })
      expect(back.json().trackingType).toBe("quantity")
    })

    describe("of a serial-tracked product", () => {
      let serialId: string
      const serial = (n: number) => `TEST-SN-${sku}-${n}`

      beforeAll(async () => {
        // Its own sku prefix, so the sku searches below still find one product.
        const payload = { sku: `TEST-SP-${Date.now()}`, title: "Serial item", categoryId, warrantyMonths: 12, trackingType: "serial" }
        serialId = (await app.inject({ method: "POST", url: "/api/v1/products", headers: { cookie: user.cookie }, payload })).json().id
      })

      afterAll(async () => {
        const units = { serialItem: { productId: serialId } }
        await db.serialItemMovement.deleteMany({ where: units })
        await db.serialItemAccessory.deleteMany({ where: units })
        await db.serialItem.deleteMany({ where: { productId: serialId } })
      })

      it("add units: stock goes up by as many, each unit with a movement", async () => {
        const res = await adjust(serialId, { reason: "Found", add: [{ serialNumber: serial(1) }, { serialNumber: serial(2), palletNumber: "P1" }] })
        expect(res.statusCode).toBe(200)
        expect(res.json().product.stockAvailable).toBe(2)
        const units = await db.serialItem.findMany({ where: { productId: serialId }, include: { movements: true }, orderBy: { id: "asc" } })
        expect(units.map((u) => [u.serialNumber, u.palletNumber, u.status])).toEqual([
          [serial(1), null, "inStock"],
          [serial(2), "P1", "inStock"],
        ])
        expect(units[0]!.movements).toMatchObject([{ fromStatus: null, toStatus: "inStock", remarks: "Found", createdBy: user.id }])
      })

      it("refuse a serial that is already used, ignoring case, or repeated in the list", async () => {
        const res = await adjust(serialId, { reason: "Found", add: [{ serialNumber: serial(1).toLowerCase() }, { serialNumber: serial(3) }, { serialNumber: serial(3) }] })
        expect(res.statusCode).toBe(409)
        expect(res.json().error).toMatchObject({ code: "SERIAL_NUMBERS_TAKEN", details: { serialNumbers: [serial(1).toLowerCase(), serial(3)] } })
        expect((await db.product.findUniqueOrThrow({ where: { id: serialId } })).stockAvailable).toBe(2)
      })

      it("remove units in stock: stock goes down by as many", async () => {
        const unit = await db.serialItem.findFirstOrThrow({ where: { serialNumber: serial(1) } })
        const res = await adjust(serialId, { reason: "Damaged", remove: [unit.id] })
        expect(res.json().product.stockAvailable).toBe(1)
        expect((await db.serialItem.findUniqueOrThrow({ where: { id: unit.id } })).status).toBe("removed")
        const again = await adjust(serialId, { reason: "Damaged", remove: [unit.id] })
        expect(again.json().error.code).toBe("SERIAL_ITEMS_NOT_AVAILABLE")
      })

      it("register serials only for stock that has none, without changing stock", async () => {
        const refused = await adjust(serialId, { reason: "Old stock", register: [{ serialNumber: serial(4) }] })
        expect(refused.json().error).toMatchObject({ code: "NO_STOCK_WITHOUT_SERIAL", details: { withoutSerial: 0 } })

        await putStockInMain(serialId, 3) // old stock without serials
        const res = await adjust(serialId, { reason: "Old stock", register: [{ serialNumber: serial(4) }] })
        expect(res.json().product.stockAvailable).toBe(3)
        expect(await db.serialItem.count({ where: { productId: serialId, status: "inStock" } })).toBe(2)
      })

      it("take a number only from stock without a serial number", async () => {
        // 3 in stock, 2 with a serial: 1 can go by number, the others by their serial.
        const refused = await adjust(serialId, { quantity: -2, reason: "Count" })
        expect(refused.statusCode).toBe(409)
        expect(refused.json().error).toMatchObject({ code: "SERIALS_NEEDED", details: { short: 1 } })
        expect((await db.product.findUniqueOrThrow({ where: { id: serialId } })).stockAvailable).toBe(3)

        expect((await adjust(serialId, { quantity: -1, reason: "Count" })).json().product.stockAvailable).toBe(2)
        expect((await adjust(serialId, { quantity: 1, reason: "Count" })).json().product.stockAvailable).toBe(3)
      })

      it("let the tracking type change while the product has units, keeping them", async () => {
        const res = await app.inject({ method: "PATCH", url: `/api/v1/products/${serialId}`, headers: { cookie: user.cookie }, payload: { trackingType: "quantity" } })
        expect(res.json().trackingType).toBe("quantity")
        expect(await db.serialItem.count({ where: { productId: serialId, status: "inStock" } })).toBe(2)
      })

      it("remove the units of a product now counted by quantity, but add none", async () => {
        const unit = await db.serialItem.findFirstOrThrow({ where: { productId: serialId, status: "inStock" } })
        expect((await adjust(serialId, { reason: "Damaged", remove: [unit.id] })).json().product.stockAvailable).toBe(2)
        expect((await adjust(serialId, { reason: "Found", add: [{ serialNumber: serial(8) }] })).json().error.code).toBe("TRACKING_MISMATCH")
      })
    })

    it("404 for an unknown product", async () => {
      expect((await adjust("PROD9999999", { quantity: 1, reason: "Count" })).statusCode).toBe(404)
    })

    it("are approved automatically while approval is off", async () => {
      const res = await adjust(id, { quantity: 1, reason: "Count" })
      expect(res.json().adjustment).toMatchObject({ status: "approved", stockChange: 1, change: { quantity: 1 } })
      expect(res.json().approvals).toMatchObject([{ decision: "approved", isAutomatic: true }])
      expect((await adjust(id, { quantity: -1, reason: "Count" })).json().product.stockAvailable).toBe(3)
    })

    describe("when they need approval", () => {
      let approver: TestUser
      const decide = (adjustmentId: number, action: string, who: TestUser, payload?: object) =>
        app.inject({ method: "POST", url: `/api/v1/products/stock-adjustments/${adjustmentId}/${action}`, headers: { cookie: who.cookie }, payload })
      const stockOf = async (productId: string) => (await db.product.findUniqueOrThrow({ where: { id: productId } })).stockAvailable

      beforeAll(async () => {
        approver = await signIn(app, ["STOCK_ADJUSTMENTS.VIEW", "STOCK_ADJUSTMENTS.APPROVE", "STOCK_ADJUSTMENTS.REJECT", "PRODUCTS.ADJUST_STOCK"])
        await setAdjustmentApproval(true)
      })

      afterAll(() => setAdjustmentApproval(false))

      it("wait as pending without moving stock, then move it when approved", async () => {
        const asked = await adjust(id, { quantity: 2, reason: "Found" })
        expect(asked.statusCode).toBe(200)
        expect(asked.json().adjustment).toMatchObject({ status: "pending", stockChange: 2, creator: { id: user.id } })
        expect(await stockOf(id)).toBe(3)

        const listed = await app.inject({ url: `/api/v1/products/stock-adjustments?status=pending&productId=${id}`, headers: { cookie: approver.cookie } })
        expect(listed.json().data.map((row: { id: number }) => row.id)).toContain(asked.json().adjustment.id)

        const approved = await decide(asked.json().adjustment.id, "approve", approver)
        expect(approved.json().adjustment.status).toBe("approved")
        expect(approved.json().approvals).toMatchObject([{ decision: "approved", isAutomatic: false, creator: { id: approver.id } }])
        expect(approved.json().product.stockAvailable).toBe(5)
        expect((await decide(asked.json().adjustment.id, "approve", approver)).json().error.code).toBe("STOCK_ADJUSTMENT_NOT_PENDING")
      })

      it("check the stock again when approved, and stay pending when it isn't there any more", async () => {
        const asked = await adjust(id, { quantity: -5, reason: "Damaged" })
        expect(asked.json().adjustment.status).toBe("pending")
        await putStockInMain(id, 4) // one sold meanwhile
        const refused = await decide(asked.json().adjustment.id, "approve", approver)
        expect(refused.statusCode).toBe(409)
        expect(refused.json().error.code).toBe("NOT_ENOUGH_STOCK")
        expect(await stockOf(id)).toBe(4)
        expect((await db.stockAdjustment.findUniqueOrThrow({ where: { id: asked.json().adjustment.id } })).status).toBe("pending")
        expect((await decide(asked.json().adjustment.id, "reject", approver, { reason: "Count again" })).json().adjustment.status).toBe("rejected")
      })

      it("are rejected with a reason, leaving stock as it is", async () => {
        const asked = await adjust(id, { quantity: 1, reason: "Found" })
        expect((await decide(asked.json().adjustment.id, "reject", approver, {})).statusCode).toBe(400)
        const rejected = await decide(asked.json().adjustment.id, "reject", approver, { reason: "No proof" })
        expect(rejected.json().adjustment.status).toBe("rejected")
        expect(rejected.json().approvals).toMatchObject([{ decision: "rejected", reason: "No proof" }])
        expect(await stockOf(id)).toBe(4)
      })

      it("are cancelled only by the one who asked", async () => {
        const asked = await adjust(id, { quantity: 1, reason: "Found" })
        const byOther = await decide(asked.json().adjustment.id, "cancel", approver)
        expect(byOther.statusCode).toBe(403)
        expect(byOther.json().error.code).toBe("NOT_ADJUSTMENT_REQUESTER")
        const cancelled = await decide(asked.json().adjustment.id, "cancel", user)
        expect(cancelled.json().adjustment.status).toBe("cancelled")
        expect(cancelled.json().approvals).toMatchObject([{ decision: "withdrawn" }])
        expect(await stockOf(id)).toBe(4)
      })

      it("are seen by their requester, by STOCK_ADJUSTMENTS.VIEW, and by nobody else", async () => {
        const asked = (await adjust(id, { quantity: 1, reason: "Shelf recount zq7" })).json().adjustment.id
        const otherAdjuster = await signIn(app, ["PRODUCTS.ADJUST_STOCK"])
        const listOf = async (who: TestUser, query: string) =>
          (await app.inject({ url: `/api/v1/products/stock-adjustments?${query}`, headers: { cookie: who.cookie } })).json().data.map((row: { id: number }) => row.id)
        const open = (who: TestUser) => app.inject({ url: `/api/v1/products/stock-adjustments/${asked}`, headers: { cookie: who.cookie } })

        expect(await listOf(user, `productId=${id}`)).toContain(asked)
        expect(await listOf(approver, "q=recount zq7")).toEqual([asked])
        expect(await listOf(otherAdjuster, `productId=${id}`)).toEqual([])
        expect((await open(user)).statusCode).toBe(200)
        expect((await open(approver)).statusCode).toBe(200)
        expect((await open(otherAdjuster)).statusCode).toBe(404)
        expect((await open(outsider)).statusCode).toBe(403)
        expect((await open(user)).json().product).not.toHaveProperty("cost")
        expect((await open(user)).json().product).not.toHaveProperty("price")
        expect((await decide(asked, "cancel", otherAdjuster)).statusCode).toBe(404)
        await decide(asked, "cancel", user)
      })

      it("can't be decided again once rejected or cancelled", async () => {
        const rejected = (await adjust(id, { quantity: 1, reason: "Found" })).json().adjustment.id
        await decide(rejected, "reject", approver, { reason: "No proof" })
        expect((await decide(rejected, "approve", approver)).json().error.code).toBe("STOCK_ADJUSTMENT_NOT_PENDING")
        expect((await decide(rejected, "reject", approver, { reason: "Again" })).json().error.code).toBe("STOCK_ADJUSTMENT_NOT_PENDING")

        const cancelled = (await adjust(id, { quantity: 1, reason: "Found" })).json().adjustment.id
        await decide(cancelled, "cancel", user)
        expect((await decide(cancelled, "approve", approver)).statusCode).toBe(409)
        expect((await decide(cancelled, "reject", approver, { reason: "Late" })).statusCode).toBe(409)
        expect((await decide(cancelled, "cancel", user)).statusCode).toBe(409)
        expect(await stockOf(id)).toBe(4)
      })

      it("are refused at once when today's stock can't cover them", async () => {
        const tooMany = await adjust(id, { quantity: -5, reason: "Damaged" })
        expect(tooMany.statusCode).toBe(409)
        expect(tooMany.json().error.code).toBe("NOT_ENOUGH_STOCK")
        expect(await db.stockAdjustment.count({ where: { productId: id, status: "pending" } })).toBe(0)
      })

      describe("of a serial-tracked product", () => {
        let serialId: string
        const serial = (n: number) => `TEST-SA-${sku}-${n}`

        beforeAll(async () => {
          const payload = { sku: `TEST-SA-${Date.now()}`, title: "Serial item", categoryId, warrantyMonths: 12, trackingType: "serial" }
          serialId = (await app.inject({ method: "POST", url: "/api/v1/products", headers: { cookie: user.cookie }, payload })).json().id
        })

        afterAll(async () => {
          const units = { serialItem: { productId: serialId } }
          await db.serialItemMovement.deleteMany({ where: units })
          await db.serialItemAccessory.deleteMany({ where: units })
          await db.serialItem.deleteMany({ where: { productId: serialId } })
        })

        it("add units only when approved", async () => {
          const asked = await adjust(serialId, { reason: "Found", add: [{ serialNumber: serial(1) }, { serialNumber: serial(2) }] })
          expect(asked.json().adjustment).toMatchObject({ status: "pending", stockChange: 2 })
          expect(await db.serialItem.count({ where: { productId: serialId } })).toBe(0)

          const approved = await decide(asked.json().adjustment.id, "approve", approver)
          expect(approved.json().product.stockAvailable).toBe(2)
          expect(await db.serialItem.count({ where: { productId: serialId, status: "inStock" } })).toBe(2)
        })

        it("refuse at once a serial already used, or a unit not in stock", async () => {
          const used = await adjust(serialId, { reason: "Found", add: [{ serialNumber: serial(1) }] })
          expect(used.json().error.code).toBe("SERIAL_NUMBERS_TAKEN")
          const notInStock = await adjust(serialId, { reason: "Damaged", remove: [2147483647] })
          expect(notInStock.json().error.code).toBe("SERIAL_ITEMS_NOT_AVAILABLE")
        })

        it("remove units only when approved", async () => {
          const unit = await db.serialItem.findFirstOrThrow({ where: { serialNumber: serial(1) } })
          const asked = await adjust(serialId, { reason: "Damaged", remove: [unit.id] })
          expect(asked.json().adjustment).toMatchObject({ status: "pending", stockChange: -1 })
          expect((await db.serialItem.findUniqueOrThrow({ where: { id: unit.id } })).status).toBe("inStock")

          const approved = await decide(asked.json().adjustment.id, "approve", approver)
          expect(approved.json().product.stockAvailable).toBe(1)
          expect((await db.serialItem.findUniqueOrThrow({ where: { id: unit.id } })).status).toBe("removed")
        })
      })

      it("need STOCK_ADJUSTMENTS.APPROVE to approve", async () => {
        const asked = await adjust(id, { quantity: 1, reason: "Found" })
        const res = await decide(asked.json().adjustment.id, "approve", user)
        expect(res.statusCode).toBe(403)
        await decide(asked.json().adjustment.id, "cancel", user)
      })
    })
  })

  it("rejects a duplicate sku with 409", async () => {
    const payload = { sku, title: "Dup", categoryId, warrantyMonths: 0, trackingType: "quantity" }
    expect((await app.inject({ method: "POST", url: "/api/v1/products", headers: { cookie: user.cookie }, payload })).statusCode).toBe(409)
  })

  it("rejects an unknown category with 400", async () => {
    const payload = { sku: `${sku}-X`, title: "X", categoryId: "CAT9999999", warrantyMonths: 0, trackingType: "quantity" }
    const res = await app.inject({ method: "POST", url: "/api/v1/products", headers: { cookie: user.cookie }, payload })
    expect(res.statusCode).toBe(400)
  })

  it("returns 400 with details for an invalid body", async () => {
    const res = await app.inject({ method: "POST", url: "/api/v1/products", headers: { cookie: user.cookie }, payload: { sku: "", warrantyMonths: -1 } })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("VALIDATION_ERROR")
  })

  it("lists with sku and category filters in the { data, total } shape", async () => {
    const res = await app.inject({ url: `/api/v1/products?sku=${sku}&categoryId=${categoryId}&page=1&limit=5`, headers: { cookie: user.cookie } })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ total: 1, data: [{ id, sku }] })
  })

  it("clears additionalInfo with null", async () => {
    const res = await app.inject({ method: "PATCH", url: `/api/v1/products/${id}`, headers: { cookie: user.cookie }, payload: { additionalInfo: null } })
    expect(res.json()).toMatchObject({ additionalInfo: null, modifiedBy: user.id })
  })

  it("serves repeat reads from Redis and refreshes after a DB change made outside the app", async () => {
    const url = `/api/v1/products/${id}`
    await app.inject({ url, headers: { cookie: user.cookie } })
    expect((await app.inject({ url, headers: { cookie: user.cookie } })).headers["x-cache"]).toBe("HIT")

    const changed = waitForChange("Product")
    // Raw SQL, bypassing services: only the trigger can notice this.
    await db.$executeRaw`UPDATE "Product" SET "warrantyMonths" = 24 WHERE id = ${id}`
    await changed

    const res = await app.inject({ url, headers: { cookie: user.cookie } })
    expect(res.headers["x-cache"]).toBe("MISS")
    expect(res.json().warrantyMonths).toBe(24)
  })

  it("checks access before serving a cached response", async () => {
    expect((await app.inject({ url: `/api/v1/products/${id}` })).statusCode).toBe(401)
    expect((await app.inject({ url: `/api/v1/products/${id}`, headers: { cookie: outsider.cookie } })).statusCode).toBe(403)
  })

  it("404s for an unknown id", async () => {
    const res = await app.inject({ url: "/api/v1/products/PROD9999999", headers: { cookie: user.cookie } })
    expect(res.statusCode).toBe(404)
  })

  it("refuses deleting a product that still holds stock", async () => {
    await putStockInMain(id, 3)
    const res = await app.inject({ method: "DELETE", url: `/api/v1/products/${id}`, headers: { cookie: user.cookie } })
    expect(res.statusCode).toBe(409)
    expect(res.json().error).toMatchObject({ code: "PRODUCT_HAS_STOCK", details: { onHand: 3, inTransit: 0 } })
    expect((await db.product.findUniqueOrThrow({ where: { id } })).isDeleted).toBe(false)
    await putStockInMain(id, 0)
  })

  it("deletes softly: deactivated, hidden from the list, kept with its history", async () => {
    const changed = waitForChange("Product")
    expect((await app.inject({ method: "DELETE", url: `/api/v1/products/${id}`, headers: { cookie: user.cookie } })).statusCode).toBe(204)
    await changed
    const res = await app.inject({ url: `/api/v1/products/${id}`, headers: { cookie: user.cookie } })
    expect(res.json()).toMatchObject({ isDeleted: true, modifiedBy: user.id })
    const list = await app.inject({ url: `/api/v1/products?sku=${sku}`, headers: { cookie: user.cookie } })
    expect(list.json().total).toBe(0)
  })
})
