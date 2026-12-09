import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { App } from "#app.js"
import { db } from "#core/db.js"
import { checkStock } from "#modules/stock/stock.service.js"
import {
  cleanupTestUsers,
  keepUserDropdown,
  mainBranchId,
  mainWarehouseId,
  pickDropdownUsers,
  putStockInMain,
  replacementWarehouseId,
  signIn,
  startApp,
  type TestUser,
} from "#test/helpers.js"

// Uses ERP-DB like every integration test, and also uses up this month's invoice and delivery note numbers
// (NumberSequence). It changes the real ITEM_VERIFIER and ITEM_ISSUER dropdowns; afterAll puts them back.

let app: App
let user: TestUser // every invoice permission
let viewer: TestUser
let customerId: string
let productId: string
let quotationId: number
let branchId: number // the test users' branch
let mainId: number // the Main warehouse
let restoreVerifiers: () => Promise<void>
let restoreIssuers: () => Promise<void>
const stamp = Date.now()

beforeAll(async () => {
  app = await startApp()
  user = await signIn(app, [
    "INVOICES.VIEW",
    "INVOICES.CREATE",
    "INVOICES.EDIT",
    "INVOICES.ADD_SERIALS",
    "INVOICES.FINALIZE",
    "INVOICES.CANCEL",
    "DELIVERY_NOTES.SET_VERIFIER",
    "DELIVERY_NOTES.SET_ISSUER",
    "PRODUCTS.ADJUST_STOCK",
    "SERIAL_ITEMS.VIEW",
  ])
  viewer = await signIn(app, ["INVOICES.VIEW"])
  branchId = await mainBranchId()
  mainId = await mainWarehouseId()
  restoreVerifiers = await keepUserDropdown("ITEM_VERIFIER")
  restoreIssuers = await keepUserDropdown("ITEM_ISSUER")
  for (const code of ["ITEM_VERIFIER", "ITEM_ISSUER"]) await pickDropdownUsers(code, [user.id, viewer.id])
  // Test rows' names and codes start with TEST-, so afterAll can remove them.
  const categoryId = (await db.category.create({ data: { name: `TEST-${stamp}` } })).id
  productId = (
    await db.product.create({
      data: {
        sku: `TEST-${stamp}`,
        title: `Test Product ${stamp}`,
        categoryId,
        warrantyMonths: 12,
        trackingType: "quantity",
        price: 1000,
        cost: 700,
      },
    })
  ).id
  await putStockInMain(productId, 5)
  customerId = (await db.customer.create({ data: { code: `TEST-${stamp}`, type: "B2B", name: `Test Customer ${stamp}`, country: "LKA" } })).id
  const quotation = await db.quotation.create({
    data: {
      quotationNumber: `TEST-QT-${stamp}`,
      salesOrderId: (await db.salesOrder.create({ data: { orderNumber: `TEST-SO-${stamp}`, branchId } })).id,
      customerId,
      salesManagerId: user.id,
      quotationDate: new Date(),
      status: "paymentConfirmed",
      grandTotal: 2000,
      branchId,
      items: {
        create: {
          lineNo: 1,
          productId,
          description: "Test line",
          quantity: 2,
          unitPrice: 1000,
          unitCost: 700,
          subtotal: 2000,
          discountAmount: 0,
          taxAmount: 0,
          lineTotal: 2000,
        },
      },
    },
  })
  quotationId = quotation.id
})

afterAll(async () => {
  const units = { serialItem: { product: { sku: { startsWith: `TEST-${stamp}` } } } }
  const orders = await db.salesOrder.findMany({
    where: { OR: [{ quotation: { customerId } }, { invoices: { some: { customerId } } }] },
    select: { id: true },
  })
  await db.invoiceSerialItem.deleteMany({ where: { invoice: { customerId } } })
  await db.serialItemMovement.deleteMany({ where: units })
  await db.serialItem.deleteMany({ where: { product: { sku: { startsWith: `TEST-${stamp}` } } } })
  await db.deliveryNote.deleteMany({ where: { invoice: { customerId } } })
  // Before the invoices: a finalized or cancelled invoice's stock movements point to it.
  await db.stockMovement.deleteMany({ where: { OR: [{ invoice: { customerId } }, { product: { sku: { startsWith: `TEST-${stamp}` } } }] } })
  await db.stockLevel.deleteMany({ where: { product: { sku: { startsWith: `TEST-${stamp}` } } } })
  await db.invoiceItem.deleteMany({ where: { invoice: { customerId } } })
  await db.invoice.deleteMany({ where: { customerId } })
  await db.quotationItem.deleteMany({ where: { quotation: { customerId } } })
  await db.quotation.deleteMany({ where: { customerId } })
  await db.salesOrder.deleteMany({ where: { id: { in: orders.map((o) => o.id) } } })
  await db.customer.deleteMany({ where: { code: `TEST-${stamp}` } })
  await db.product.deleteMany({ where: { sku: { startsWith: `TEST-${stamp}` } } })
  await db.category.deleteMany({ where: { name: `TEST-${stamp}` } })
  await restoreVerifiers()
  await restoreIssuers()
  await cleanupTestUsers()
  await app.close()
})

const post = (who: TestUser, url: string, payload: object = {}) =>
  app.inject({ method: "POST", url: `/api/v1/invoices${url}`, headers: { cookie: who.cookie }, payload })
const line = (quantity: number, unitPrice = 900) => ({ productId, quantity, unitPrice })
const stock = async () => ({
  ...(await db.product.findUniqueOrThrow({ where: { id: productId }, select: { stockAvailable: true, stockCommitted: true } })),
  inMain: (await db.stockLevel.findUnique({ where: { productId_warehouseId: { productId, warehouseId: mainId } } }))?.onHand ?? 0,
})
const issueNote = async (invoiceId: number) => {
  const note = await db.deliveryNote.findFirstOrThrow({ where: { invoiceId } })
  const set = (action: "verifier" | "issuer", payload: object) =>
    app.inject({ method: "POST", url: `/api/v1/delivery-notes/${note.id}/${action}`, headers: { cookie: user.cookie }, payload })
  // The goods are in Main, so verifying from Replacement is refused.
  const elsewhere = await set("verifier", { userId: user.id, warehouseId: await replacementWarehouseId() })
  expect(elsewhere.json().error).toMatchObject({ code: "NOT_ENOUGH_STOCK", message: expect.stringMatching(/free in Replacement/) })
  expect((await set("verifier", { userId: user.id, warehouseId: mainId })).statusCode).toBe(200)
  return set("issuer", { userId: viewer.id })
}

describe("invoices", () => {
  let id: number

  it("needs INVOICES.CREATE", async () => {
    const res = await post(viewer, "", { quotationId, paymentMethod: "cash", dueDate: "2026-12-01", items: [line(2)] })
    expect(res.statusCode).toBe(403)
  })

  it.each([
    ["no lines", { paymentMethod: "cash", items: [] }],
    ["no payment method", { items: [line(1)] }],
    ["payment details with cash", { paymentMethod: "cash", paymentDetails: "HNB", items: [line(1)] }],
  ])("refuses a sales invoice with %s", async (_, payload) => {
    const res = await post(user, "", { quotationId, dueDate: "2026-12-01", ...payload })
    expect(res.statusCode).toBe(400)
  })

  it("refuses more than the available stock", async () => {
    const res = await post(user, "", { quotationId, paymentMethod: "cash", dueDate: "2026-12-01", items: [line(6)] })
    expect(res.statusCode).toBe(409)
    expect(res.json().error).toMatchObject({ code: "INSUFFICIENT_STOCK", details: { shortages: [{ productId, needed: 6, available: 5 }] } })
  })

  it("creates a draft from the quotation, with its own prices and its creator's branch, and locks the quotation", async () => {
    const res = await post(user, "", { quotationId, paymentMethod: "cash", dueDate: "2026-12-01", items: [line(2)] })
    expect(res.statusCode).toBe(201)
    const invoice = res.json()
    id = invoice.id
    expect(invoice).toMatchObject({ status: "draft", invoiceNumber: null, customerId, salesManagerId: user.id, subtotal: 1800, branchId })
    expect(invoice).toMatchObject({ type: "sales", serviceCharge: null, serviceTaxRate: null })
    expect(invoice.draftNumber).toMatch(/^IN\d{2}[A-Z]{3}01\d{6}-draft$/)
    expect(invoice.quotation).toMatchObject({ id: quotationId, items: [{ productId, unitPrice: 1000 }] })
    expect(invoice.items).toMatchObject([{ productId, unitPrice: 900, unitCost: 700 }])
    expect((await db.quotation.findUniqueOrThrow({ where: { id: quotationId } })).status).toBe("invoiceCreated")
  })

  it("allows one invoice per quotation", async () => {
    const res = await post(user, "", { quotationId, paymentMethod: "cash", dueDate: "2026-12-01", items: [line(1)] })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe("INVOICE_EXISTS")
  })

  it("finalizes: numbers it and commits the stock, which stays on the shelf", async () => {
    const res = await post(user, `/${id}/finalize`)
    expect(res.statusCode).toBe(200)
    expect(res.json().invoiceNumber).toMatch(/^IN\d{2}[A-Z]{3}01\d{6}$/)
    expect(await stock()).toEqual({ stockAvailable: 3, stockCommitted: 2, inMain: 5 })
    expect(await checkStock([productId])).toEqual([])
    expect(res.json().deliveryNote).toMatchObject({ status: "draft", deliveryNoteNumber: expect.stringMatching(/^DN\d{2}[A-Z]{3}01\d{6}-draft$/) })
    expect((await db.deliveryNote.findFirstOrThrow({ where: { invoiceId: id } })).branchId).toBe(branchId) // the finalizer's
    const edit = await app.inject({ method: "PATCH", url: `/api/v1/invoices/${id}`, headers: { cookie: user.cookie }, payload: { notes: "x" } })
    expect(edit.json().error.code).toBe("INVOICE_NOT_DRAFT")
  })

  it("cancels before the delivery note is issued: releases the stock and gives back the quotation's status", async () => {
    const res = await post(user, `/${id}/cancel`)
    expect(res.statusCode).toBe(200)
    expect(res.json().status).toBe("cancelledAfterFinalized")
    expect(res.json().deliveryNote.status).toBe("cancelled")
    expect(await stock()).toEqual({ stockAvailable: 5, stockCommitted: 0, inMain: 5 })
    expect(await checkStock([productId])).toEqual([])
    expect((await db.quotation.findUniqueOrThrow({ where: { id: quotationId } })).status).toBe("paymentConfirmed")
  })

  it("issuing the delivery note takes the goods out of Main; cancelling then returns them there", async () => {
    const draft = await post(user, "", { quotationId, paymentMethod: "cash", dueDate: "2026-12-01", items: [line(2)] })
    const invoiceId = draft.json().id
    expect((await post(user, `/${invoiceId}/finalize`)).statusCode).toBe(200)

    const issued = await issueNote(invoiceId)
    expect(issued.statusCode).toBe(200)
    expect(issued.json().status).toBe("issued")
    expect((await db.deliveryNote.findFirstOrThrow({ where: { invoiceId } })).warehouseId).toBe(mainId)
    expect(await stock()).toEqual({ stockAvailable: 3, stockCommitted: 0, inMain: 3 })
    expect(await checkStock([productId])).toEqual([])

    expect((await post(user, `/${invoiceId}/cancel`)).statusCode).toBe(200)
    expect(await stock()).toEqual({ stockAvailable: 5, stockCommitted: 0, inMain: 5 })
    expect(await checkStock([productId])).toEqual([])
    const kinds = await db.stockMovement.findMany({ where: { invoiceId }, orderBy: { id: "asc" }, select: { kind: true, warehouseId: true } })
    expect(kinds).toEqual([
      { kind: "committed", warehouseId: null },
      { kind: "issued", warehouseId: mainId },
      { kind: "returned", warehouseId: mainId },
    ])
  })
})

describe("serial numbers on invoices", () => {
  let serialProductId: string
  let id: number
  const serial = (n: number) => `TEST-INV-${stamp}-${n}`
  const scan = (code: string, warehouseId = mainId) => post(user, `/${id}/serials/scan`, { code, warehouseId })

  beforeAll(async () => {
    const product = await db.product.findUniqueOrThrow({ where: { id: productId }, select: { categoryId: true } })
    serialProductId = (
      await db.product.create({
        data: { sku: `TEST-${stamp}-SN`, title: "Inverter", categoryId: product.categoryId, warrantyMonths: 60, trackingType: "serial", price: 500 },
      })
    ).id
    await putStockInMain(serialProductId, 3)
    for (const n of [1, 2, 3]) {
      await db.serialItem.create({
        data: { productId: serialProductId, serialNumber: serial(n), palletNumber: n < 3 ? `TEST-PAL-${stamp}` : null, warehouseId: mainId },
      })
    }
    const quotation = await db.quotation.create({
      data: {
        quotationNumber: `TEST-QT-${stamp}-SN`,
        salesOrderId: (await db.salesOrder.create({ data: { orderNumber: `TEST-SO-${stamp}-SN`, branchId } })).id,
        customerId,
        salesManagerId: user.id,
        quotationDate: new Date(),
        status: "paymentConfirmed",
        grandTotal: 1000,
        branchId,
      },
    })
    const draft = await post(user, "", {
      quotationId: quotation.id,
      paymentMethod: "cash",
      dueDate: "2026-12-01",
      items: [{ productId: serialProductId, quantity: 2, unitPrice: 500 }],
    })
    expect(draft.statusCode).toBe(201)
    id = draft.json().id
    expect(draft.json().items[0]).toMatchObject({ warrantyMonths: 60, warrantyEndsAt: null })
  })

  it("refuses to put a serial-tracked product on two lines", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/invoices/${id}`,
      headers: { cookie: user.cookie },
      payload: { items: [{ productId: serialProductId, quantity: 1 }, { productId: serialProductId, quantity: 1 }] },
    })
    expect(res.statusCode).toBe(400)
  })

  it("refuses to finalize before every unit is scanned", async () => {
    const res = await post(user, `/${id}/finalize`)
    expect(res.statusCode).toBe(409)
    expect(res.json().error).toMatchObject({ code: "SERIALS_MISSING", details: { lines: [{ quantity: 2, scanned: 0 }] } })
  })

  it("refuses a unit that isn't in the warehouse scanned in", async () => {
    const res = await scan(serial(1), await replacementWarehouseId())
    expect(res.json().error).toMatchObject({ code: "SERIAL_NOT_AVAILABLE", message: `${serial(1)} is in Main, not Replacement` })
  })

  it("scans a unit by its serial, ignoring case, and refuses it twice or an unknown code", async () => {
    const res = await scan(serial(1).toLowerCase())
    expect(res.json()).toEqual({ added: [{ serialItemId: expect.any(Number), serialNumber: serial(1), sku: `TEST-${stamp}-SN` }], skipped: 0 })
    expect((await scan(serial(1))).json().error.code).toBe("SERIAL_NOT_AVAILABLE")
    expect((await scan("TEST-NOPE")).json().error.code).toBe("SERIAL_NOT_FOUND")
  })

  it("scans only in the warehouse the invoice's units are in", async () => {
    const res = await scan(serial(2), await replacementWarehouseId())
    expect(res.json().error).toMatchObject({ code: "SERIAL_NOT_AVAILABLE", message: expect.stringMatching(/scanned in Main/) })
  })

  it("scans a pallet: adds its units the line still needs, skips the rest", async () => {
    const res = await scan(`TEST-PAL-${stamp}`)
    expect(res.json()).toMatchObject({ added: [{ serialNumber: serial(2) }], skipped: 1 })
    expect((await scan(serial(3))).json().error.message).toMatch(/All 2 of/)
  })

  it("takes a wrong scan off again", async () => {
    const unit = await db.serialItem.findFirstOrThrow({ where: { serialNumber: serial(2) } })
    const res = await app.inject({ method: "DELETE", url: `/api/v1/invoices/${id}/serials/${unit.id}`, headers: { cookie: user.cookie } })
    expect(res.statusCode).toBe(204)
    expect((await scan(serial(3))).json().added).toHaveLength(1)
  })

  it("keeps a scanned unit for the draft: a stock adjustment can't remove it", async () => {
    const unit = await db.serialItem.findFirstOrThrow({ where: { serialNumber: serial(1) } })
    const res = await app.inject({
      method: "POST",
      url: `/api/v1/products/${serialProductId}/stock-adjustments`,
      headers: { cookie: user.cookie },
      payload: { warehouseId: mainId, reason: "Damaged", remove: [unit.id] },
    })
    expect(res.statusCode).toBe(409)
    expect(res.json().error).toMatchObject({ code: "SERIAL_ITEMS_PICKED", details: { picks: [{ serialNumber: serial(1) }] } })
    expect((await db.serialItem.findUniqueOrThrow({ where: { id: unit.id } })).status).toBe("inStock")
    const list = await app.inject({ method: "GET", url: `/api/v1/serial-items?productId=${serialProductId}`, headers: { cookie: user.cookie } })
    const shown = list.json().data.find((row: { id: number }) => row.id === unit.id)
    expect(shown.pickedOn).toEqual({ id, draftNumber: expect.stringMatching(/-draft$/) })
  })

  it("finalizes: sells the scanned units, takes the stock and starts the warranty", async () => {
    const res = await post(user, `/${id}/finalize`)
    expect(res.statusCode).toBe(200)
    expect(res.json().items[0].warrantyEndsAt).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(res.json().serialPicks.map((pick: { serialItem: { serialNumber: string } }) => pick.serialItem.serialNumber)).toEqual([serial(1), serial(3)])
    const units = await db.serialItem.findMany({ where: { productId: serialProductId }, orderBy: { serialNumber: "asc" } })
    expect(units.map((unit) => [unit.status, unit.invoiceId, unit.warehouseId])).toEqual([["sold", id, mainId], ["inStock", null, mainId], ["sold", id, mainId]])
    expect((await db.product.findUniqueOrThrow({ where: { id: serialProductId } })).stockAvailable).toBe(1)
    expect(await checkStock([serialProductId])).toEqual([])
  })

  it("cancels: the units go back into stock", async () => {
    const res = await post(user, `/${id}/cancel`)
    expect(res.json().serialPicks).toEqual([])
    expect(await db.serialItem.count({ where: { productId: serialProductId, status: "inStock", warehouseId: mainId } })).toBe(3)
    expect((await db.product.findUniqueOrThrow({ where: { id: serialProductId } })).stockAvailable).toBe(3)
    expect(await checkStock([serialProductId])).toEqual([])
  })
})
