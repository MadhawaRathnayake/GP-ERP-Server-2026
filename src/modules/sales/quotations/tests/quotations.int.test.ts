import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { App } from "#app.js"
import { db } from "#core/db.js"
import { cleanupTestUsers, keepUserDropdown, pickDropdownUsers, signIn, startApp, waitForChange, type TestUser } from "#test/helpers.js"
import { getSettings } from "#modules/admin/settings/settings.service.js"
import { EXPIRY_REASON, expireOldQuotations } from "../quotations.service.expiry.js"

let app: App
let user: TestUser // every quotation permission
let seller: TestUser // view, create and edit, but no status changes
let noAccess: TestUser
let customerId: string
let productId: string
let vatRate: number
let restoreSalesManagers: () => Promise<void>
const stamp = Date.now()
const title = `Test Product ${stamp}`

beforeAll(async () => {
  app = await startApp()
  user = await signIn(app, [
    "QUOTATIONS.VIEW",
    "QUOTATIONS.CREATE",
    "QUOTATIONS.EDIT",
    "QUOTATIONS.DELETE",
    "QUOTATIONS.RESTORE",
    "QUOTATIONS.CONFIRM_PAYMENT",
    "QUOTATIONS.CONFIRM_CREDIT",
    "QUOTATIONS.UNDO_CONFIRMATION",
    "QUOTATIONS.CANCEL",
    "QUOTATIONS.REOPEN",
  ])
  seller = await signIn(app, ["QUOTATIONS.VIEW", "QUOTATIONS.CREATE", "QUOTATIONS.EDIT"])
  noAccess = await signIn(app, ["PRODUCTS.VIEW"])
  // Test rows' names and codes start with TEST-, so afterAll can remove them.
  const categoryId = (await db.category.create({ data: { name: `TEST-${stamp}` } })).id
  productId = (
    await db.product.create({
      data: { sku: `TEST-${stamp}`, title, categoryId, warrantyMonths: 12, trackingType: "quantity", price: 1000, cost: 700 },
    })
  ).id
  customerId = (await db.customer.create({ data: { code: `TEST-${stamp}`, type: "B2B", name: `Test Customer ${stamp}`, country: "LKA" } })).id
  vatRate = (await getSettings()).vatRate
  // Only user and seller can be picked as sales manager while this file runs; afterAll puts the real list back.
  restoreSalesManagers = await keepUserDropdown("SALES_MANAGER")
  const changed = waitForChange("UserDropdownUser") // so no cached sales manager list from before is served
  await pickDropdownUsers("SALES_MANAGER", [user.id, seller.id])
  await changed
})

// Quotations first: their sales manager is a test user, and a user with quotations can't be removed.
afterAll(async () => {
  // Every quotation (and its invoice) has a sales order (Restrict): collect them first, remove them after their
  // documents.
  const orders = await db.salesOrder.findMany({
    where: { OR: [{ quotation: { customerId } }, { invoices: { some: { customer: { code: { startsWith: `TEST-${stamp}` } } } } }] },
    select: { id: true },
  })
  // Invoices before quotations: an invoice points at its quotation.
  await db.invoice.deleteMany({ where: { customer: { code: { startsWith: `TEST-${stamp}` } } } })
  await db.quotationItem.deleteMany({ where: { quotation: { customerId } } })
  await db.quotation.deleteMany({ where: { customerId } })
  await db.salesOrder.deleteMany({ where: { id: { in: orders.map((order) => order.id) } } })
  await restoreSalesManagers()
  await db.customer.deleteMany({ where: { code: { startsWith: `TEST-${stamp}` } } })
  await db.product.deleteMany({ where: { sku: { startsWith: `TEST-${stamp}` } } })
  await db.category.deleteMany({ where: { name: `TEST-${stamp}` } })
  await cleanupTestUsers()
  await app.close()
})

// The signed-in user is the sales manager unless the payload says otherwise.
const create = (who: TestUser, payload: object) =>
  app.inject({ method: "POST", url: "/api/v1/quotations", headers: { cookie: who.cookie }, payload: { salesManagerId: who.id, ...payload } })
const patch = (who: TestUser, id: number, payload: object) =>
  app.inject({ method: "PATCH", url: `/api/v1/quotations/${id}`, headers: { cookie: who.cookie }, payload })
const round2 = (n: number) => Math.round(n * 100) / 100

describe("quotations", () => {
  let id: number

  it("requires a session and QUOTATIONS.VIEW", async () => {
    expect((await app.inject({ url: "/api/v1/quotations" })).statusCode).toBe(401)
    expect((await app.inject({ url: "/api/v1/quotations", headers: { cookie: noAccess.cookie } })).statusCode).toBe(403)
  })

  it("offers the sales managers chosen in Admin → Dropdowns", async () => {
    const res = await app.inject({ url: "/api/v1/quotations/sales-managers", headers: { cookie: seller.cookie } })
    expect(res.statusCode).toBe(200)
    expect(res.json().map((manager: { id: string }) => manager.id).sort()).toEqual([user.id, seller.id].sort())
  })

  it("creates an active quotation and works out the amounts", async () => {
    const res = await create(user, {
      customerId,
      validUntil: "2099-12-31",
      items: [{ productId, quantity: 5, unitPrice: 950, discountType: "percentage", discountValue: 10 }],
    })
    expect(res.statusCode).toBe(201)
    const taxAmount = round2((4275 * vatRate) / 100)
    expect(res.json()).toMatchObject({
      customerId,
      customer: { id: customerId, code: `TEST-${stamp}` },
      salesManagerId: user.id,
      status: "active",
      validUntil: "2099-12-31",
      subtotal: 4750,
      discountTotal: 475,
      taxTotal: taxAmount,
      grandTotal: round2(4275 + taxAmount),
      createdBy: user.id,
      isDeleted: false,
    })
    expect(res.json().quotationDate).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(res.json().items).toEqual([
      expect.objectContaining({
        lineNo: 1,
        productId,
        product: { sku: `TEST-${stamp}`, description: null, imageUrl: null },
        description: title,
        quantity: 5,
        unitPrice: 950,
        unitCost: 700,
        taxRate: vatRate,
        subtotal: 4750,
        discountAmount: 475,
        taxAmount,
      }),
    ])
    id = res.json().id
  })

  it("defaults the price to the product's and ignores amounts sent by the client", async () => {
    const res = await create(user, { customerId, grandTotal: 1, items: [{ productId, quantity: 1, unitCost: 1, subtotal: 1 }] })
    expect(res.statusCode).toBe(201)
    expect(res.json().subtotal).toBe(1000)
    expect(res.json().items[0]).toMatchObject({ unitPrice: 1000, unitCost: 700, subtotal: 1000 })
  })

  it.each([
    ["a discount over the line subtotal", { items: [{ productId, quantity: 1, discountType: "fixed", discountValue: 1001 }] }],
    ["a percentage over 100", { items: [{ productId, quantity: 1, discountType: "percentage", discountValue: 101 }] }],
    ["a discount value without a discount type", { items: [{ productId, quantity: 1, discountValue: 5 }] }],
    ["no lines", { items: [] }],
    ["validUntil before the quotation date", { quotationDate: "2026-11-04", validUntil: "2026-11-03", items: [{ productId, quantity: 1 }] }],
    ["an unknown product", { items: [{ productId: "PROD999999999", quantity: 1 }] }],
    ["a sales manager who isn't in the dropdown", { salesManagerId: "USER99999999", items: [{ productId, quantity: 1 }] }],
  ])("rejects %s", async (_, payload) => {
    const res = await create(user, { customerId, ...payload })
    expect(res.statusCode).toBe(400)
  })

  it("replaces the lines on edit and keeps the old ones as deleted rows", async () => {
    const res = await patch(user, id, { items: [{ productId, quantity: 2, description: "Two units" }] })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ subtotal: 2000, discountTotal: 0, modifiedBy: user.id })
    expect(res.json().items).toHaveLength(1)
    expect(res.json().items[0]).toMatchObject({ lineNo: 1, description: "Two units", quantity: 2 })
    expect(await db.quotationItem.count({ where: { quotationId: id, isDeleted: true } })).toBe(1)
  })

  it("needs each status change's own permission, not QUOTATIONS.EDIT", async () => {
    const res = await patch(seller, id, { status: "paymentConfirmed" })
    expect(res.statusCode).toBe(403)
    expect(res.json().error).toMatchObject({ code: "FORBIDDEN", details: { permission: "QUOTATIONS.CONFIRM_PAYMENT" } })
  })

  it("lets users set the status, but not invoiceCreated", async () => {
    expect((await patch(user, id, { status: "paymentConfirmed" })).json()).toMatchObject({
      status: "paymentConfirmed",
      confirmedById: user.id,
      confirmedBy: { id: user.id },
    })
    expect((await patch(user, id, { status: "invoiceCreated" })).statusCode).toBe(400)
  })

  it("cancels only with a reason, and keeps who, when and why", async () => {
    const res = await patch(user, id, { status: "cancelled" })
    expect(res.statusCode).toBe(400)
    expect((await patch(user, id, { status: "cancelled", cancelReason: "   " })).statusCode).toBe(400)
    expect((await patch(user, id, { notes: "x", cancelReason: "Not cancelling" })).statusCode).toBe(400)
    expect(await db.quotation.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "paymentConfirmed", cancelReason: null })
  })

  it("remembers the confirmation a cancelled quotation had", async () => {
    expect((await patch(user, id, { status: "cancelled", cancelReason: " Customer bought elsewhere " })).json()).toMatchObject({
      status: "cancelledAfterPayment",
      confirmedById: user.id,
      cancelReason: "Customer bought elsewhere",
      cancelledBy: user.id,
    })
    expect((await patch(user, id, { status: "cancelled" })).json().status).toBe("cancelledAfterPayment")
    expect((await patch(user, id, { status: "cancelledAfterCredit" })).statusCode).toBe(400)
    expect((await patch(user, id, { status: "paymentConfirmed" })).json().status).toBe("paymentConfirmed")
  })

  it("accepts the saved sales manager back unchanged after they leave the dropdown", async () => {
    const quotation = (await create(seller, { customerId, items: [{ productId, quantity: 1 }] })).json()
    await pickDropdownUsers("SALES_MANAGER", [user.id])
    const res = await patch(user, quotation.id, { salesManagerId: seller.id, notes: "Same manager" })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ salesManagerId: seller.id, notes: "Same manager" })
    await pickDropdownUsers("SALES_MANAGER", [user.id, seller.id])
  })

  it("only edits or deletes an active quotation, but its status can still change", async () => {
    const edit = await patch(user, id, { notes: "After confirming" })
    expect(edit.statusCode).toBe(409)
    expect(edit.json().error.code).toBe("QUOTATION_NOT_ACTIVE")
    const del = await app.inject({ method: "DELETE", url: `/api/v1/quotations/${id}`, headers: { cookie: user.cookie } })
    expect(del.statusCode).toBe(409)
    expect((await patch(user, id, { status: "active" })).json().status).toBe("active")
  })

  it("locks a quotation once it has an invoice", async () => {
    const locked = (await create(user, { customerId, items: [{ productId, quantity: 1 }] })).json().id
    await db.quotation.update({ where: { id: locked }, data: { status: "invoiceCreated" } })
    const edit = await patch(user, locked, { notes: "Too late" })
    expect(edit.statusCode).toBe(409)
    expect(edit.json().error.code).toBe("QUOTATION_INVOICED")
    const del = await app.inject({ method: "DELETE", url: `/api/v1/quotations/${locked}`, headers: { cookie: user.cookie } })
    expect(del.statusCode).toBe(409)
  })

  it("cancels an invoiced quotation only once its invoice is cancelled, and never reopens it", async () => {
    const made = (await create(user, { customerId, items: [{ productId, quantity: 1 }] })).json()
    const quotation = await db.quotation.update({ where: { id: made.id }, data: { status: "invoiceCreated" } })
    const invoice = await db.invoice.create({
      data: {
        draftNumber: `TEST-${stamp}-QI-draft`,
        quotationId: quotation.id,
        salesOrderId: quotation.salesOrderId,
        customerId,
        salesManagerId: user.id,
        dueDate: new Date(),
        branchId: quotation.branchId,
      },
    })
    const refused = await patch(user, quotation.id, { status: "cancelled", cancelReason: "Wrong order" })
    expect(refused.json().error).toMatchObject({
      code: "INVOICE_NOT_CANCELLED",
      message: `Invoice ${invoice.draftNumber} has already been created. Cancel it before cancelling this quotation.`,
    })
    await db.invoice.update({ where: { id: invoice.id }, data: { status: "cancelled" } })
    const res = await patch(user, quotation.id, { status: "cancelled", cancelReason: "Wrong order" })
    expect(res.json()).toMatchObject({ status: "cancelledAfterFinalized", cancelReason: "Wrong order" })
    expect((await patch(user, quotation.id, { status: "active" })).json().error.code).toBe("QUOTATION_INVOICED")
  })

  it("filters the list by customer", async () => {
    const res = await app.inject({ url: `/api/v1/quotations?customerId=${customerId}`, headers: { cookie: user.cookie } })
    expect(res.statusCode).toBe(200)
    expect(res.json().total).toBeGreaterThanOrEqual(1)
    expect(res.json().data.every((q: { customerId: string }) => q.customerId === customerId)).toBe(true)
    expect(res.json().data[0].items).toBeUndefined()
  })

  it("soft-deletes and restores", async () => {
    const changed = waitForChange("Quotation")
    const del = await app.inject({ method: "DELETE", url: `/api/v1/quotations/${id}`, headers: { cookie: user.cookie } })
    expect(del.statusCode).toBe(204)
    await changed
    const list = await app.inject({ url: `/api/v1/quotations?customerId=${customerId}`, headers: { cookie: user.cookie } })
    expect(list.json().data.some((q: { id: number }) => q.id === id)).toBe(false)
    const all = await app.inject({ url: `/api/v1/quotations?customerId=${customerId}&includeDeleted=true`, headers: { cookie: user.cookie } })
    expect(all.json().data.some((q: { id: number }) => q.id === id)).toBe(true)
    const restored = await patch(user, id, { isDeleted: false })
    expect(restored.json()).toMatchObject({ isDeleted: false, items: [expect.objectContaining({ quantity: 2 })] })
  })

  it("is for a sale only: service and warranty fields are not taken", async () => {
    const delivery = { deliveryLocation: "Colombo warehouse" }
    // A service quotation used to have a charge and no lines: now it has no lines, so it is refused.
    expect((await create(user, { customerId, type: "service", serviceCharge: 5000 })).statusCode).toBe(400)

    const created = await create(user, {
      customerId,
      ...delivery,
      type: "warranty",
      productModel: "Model X",
      oldSerialItemId: 1,
      serviceCharge: 5000,
      items: [{ productId, quantity: 1 }],
    })
    expect(created.statusCode).toBe(201)
    expect(created.json()).toMatchObject({ ...delivery, subtotal: 1000, items: [expect.objectContaining({ quantity: 1 })] })
    for (const field of ["type", "productModel", "oldSerialItemId", "serviceCharge", "serviceTaxRate"]) {
      expect(created.json()).not.toHaveProperty(field)
    }
    expect(created.json().quotationNumber).toMatch(/^QT\d{2}[A-Z]{3}01\d{6}$/)
  })

  it("can be a pre-order", async () => {
    const res = await create(user, { customerId, isPreOrdered: true, items: [{ productId, quantity: 1 }] })
    expect(res.json().isPreOrdered).toBe(true)
  })

  it("puts a serial-tracked product on one line, as its invoice needs it", async () => {
    const product = await db.product.findUniqueOrThrow({ where: { id: productId }, select: { categoryId: true } })
    const serialId = (
      await db.product.create({
        data: { sku: `TEST-${stamp}-S`, title, categoryId: product.categoryId, warrantyMonths: 12, trackingType: "serial", price: 1000, cost: 700 },
      })
    ).id
    const twice = await create(user, { customerId, items: [{ productId: serialId, quantity: 2 }, { productId: serialId, quantity: 1 }] })
    expect(twice.statusCode).toBe(400)
    const quantityTwice = await create(user, { customerId, items: [{ productId, quantity: 2 }, { productId, quantity: 1 }] })
    expect(quantityTwice.statusCode).toBe(201)
  })

  it("returns 404 for an unknown id", async () => {
    expect((await app.inject({ url: "/api/v1/quotations/999999999", headers: { cookie: user.cookie } })).statusCode).toBe(404)
  })
})

// Also cancels the real old active quotations in ERP-DB, as the daily job does anyway.
describe("automatic cancelling", () => {
  it("marks expired an active quotation no person dated or changed in 3 days, never a confirmed one; reopening gives 3 more", async () => {
    const make = async () => (await create(user, { customerId, items: [{ productId, quantity: 1 }] })).json().id as number
    const [stale, imported, confirmed, editedLately] = [await make(), await make(), await make(), await make()]
    expect((await patch(user, confirmed, { status: "paymentConfirmed" })).statusCode).toBe(200)
    const longAgo = new Date()
    longAgo.setUTCDate(longAgo.getUTCDate() - 4)
    await db.quotation.updateMany({ where: { id: { in: [stale, confirmed] } }, data: { quotationDate: longAgo, createdAt: longAgo, modifiedAt: longAgo } })
    await db.quotation.update({ where: { id: editedLately }, data: { quotationDate: longAgo, createdAt: longAgo, modifiedAt: new Date(), modifiedBy: user.id } })
    // Touched lately by the import, not by a person.
    await db.quotation.update({ where: { id: imported }, data: { quotationDate: longAgo, createdAt: longAgo, modifiedAt: new Date(), modifiedBy: null } })

    expect(await expireOldQuotations()).toBeGreaterThanOrEqual(1)
    const statusOf = async (id: number) => (await db.quotation.findUniqueOrThrow({ where: { id } })).status
    expect(await statusOf(stale)).toBe("expired")
    expect(await statusOf(imported)).toBe("expired")
    expect(await statusOf(confirmed)).toBe("paymentConfirmed")
    expect(await statusOf(editedLately)).toBe("active")
    expect(await db.quotation.findUniqueOrThrow({ where: { id: stale } })).toMatchObject({
      cancelReason: EXPIRY_REASON,
      cancelledAt: expect.any(Date),
    })

    expect((await patch(seller, stale, { status: "active" })).statusCode).toBe(403)
    expect((await patch(user, stale, { status: "active" })).json().status).toBe("active")
    await expireOldQuotations()
    expect(await statusOf(stale)).toBe("active")
  })

  it("leaves alone one dated or changed 2 days ago", async () => {
    const recent = (await create(user, { customerId, items: [{ productId, quantity: 1 }] })).json().id as number
    const twoDaysAgo = new Date()
    twoDaysAgo.setUTCDate(twoDaysAgo.getUTCDate() - 2)
    await db.quotation.update({ where: { id: recent }, data: { quotationDate: twoDaysAgo, createdAt: twoDaysAgo, modifiedAt: twoDaysAgo } })
    await expireOldQuotations()
    expect((await db.quotation.findUniqueOrThrow({ where: { id: recent } })).status).toBe("active")
  })

  it("lets an expired quotation be edited and confirmed as if it were active", async () => {
    const make = async () => (await create(user, { customerId, items: [{ productId, quantity: 1 }] })).json().id as number
    const [paid, credited] = [await make(), await make()]
    await db.quotation.updateMany({ where: { id: { in: [paid, credited] } }, data: { status: "expired" } })

    const edited = await patch(user, paid, { notes: "still wanted" })
    expect(edited.statusCode).toBe(200)
    expect(edited.json().status).toBe("expired")
    expect((await patch(user, paid, { status: "paymentConfirmed" })).json().status).toBe("paymentConfirmed")
    expect((await patch(user, credited, { status: "creditConfirmed" })).json().status).toBe("creditConfirmed")
  })
})

describe("a create sent twice with one Idempotency-Key", () => {
  const send = (key: string) =>
    app.inject({
      method: "POST",
      url: "/api/v1/quotations",
      headers: { cookie: seller.cookie, "idempotency-key": key },
      payload: { salesManagerId: seller.id, customerId, items: [{ productId, quantity: 1 }] },
    })

  it("makes one quotation, one after the other or at the same instant", async () => {
    const key = crypto.randomUUID()
    const first = await send(key)
    const again = await send(key)
    expect(first.statusCode).toBe(201)
    expect(again.statusCode).toBe(201)
    expect(again.json()).toEqual(first.json())

    const together = crypto.randomUUID()
    const [a, b] = await Promise.all([send(together), send(together)])
    expect([a.statusCode, b.statusCode]).toEqual([201, 201])
    expect(a.json().id).toBe(b.json().id)
    expect(await db.quotation.count({ where: { requestKey: { in: [key, together] } } })).toBe(2)
  })

  it("refuses a key that isn't a UUID", async () => {
    expect((await send("not-a-uuid")).statusCode).toBe(400)
  })
})
