import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { App } from "#app.js"
import { db } from "#core/db.js"
import { checkStock } from "#modules/warehouse/stock/stock.service.js"
import {
  cleanupTestUsers,
  keepApprovalRule,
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
// (NumberSequence). It changes the real ITEM_VERIFIER, ITEM_ISSUER and ITEM_PREPARER dropdowns and the
// INVOICE_CANCELLATIONS approval rule; afterAll puts them back.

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
let restorePreparers: () => Promise<void>
let savedRule: Awaited<ReturnType<typeof db.approvalRule.findUnique>>
let restoreAdjustmentRule: () => Promise<void>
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
    "INVOICES.CANCEL_FINALIZED",
    "INVOICES.SET_PREPARER",
    "INVOICES.APPROVE_CANCEL",
    "INVOICES.REJECT_CANCEL",
    "INVOICES.CREATE_DELIVERY_NOTE",
    "DELIVERY_NOTES.SET_VERIFIER",
    "DELIVERY_NOTES.CANCEL",
    "DELIVERY_NOTES.SET_ISSUER",
    "DELIVERY_NOTES.CONFIRM_DELIVERED",
    "PRODUCTS.ADJUST_STOCK",
    "SERIAL_ITEMS.VIEW",
  ])
  viewer = await signIn(app, ["INVOICES.VIEW"])
  branchId = await mainBranchId()
  mainId = await mainWarehouseId()
  restoreVerifiers = await keepUserDropdown("ITEM_VERIFIER")
  restoreIssuers = await keepUserDropdown("ITEM_ISSUER")
  restorePreparers = await keepUserDropdown("ITEM_PREPARER")
  for (const code of ["ITEM_VERIFIER", "ITEM_ISSUER", "ITEM_PREPARER"]) await pickDropdownUsers(code, [user.id, viewer.id])
  // Cancelling at once, until the tests of approval turn it on.
  savedRule = await db.approvalRule.findUnique({ where: { id: "INVOICE_CANCELLATIONS" } })
  await cancelNeedsApproval(false)
  restoreAdjustmentRule = await keepApprovalRule("STOCK_ADJUSTMENTS", false)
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
  await db.stockAdjustment.deleteMany({ where: { product: { sku: { startsWith: `TEST-${stamp}` } } } })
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
  await restorePreparers()
  // No row meant "required", so the row is kept as required rather than removed.
  await cancelNeedsApproval(savedRule?.isRequired ?? true)
  await restoreAdjustmentRule()
  await cleanupTestUsers()
  await app.close()
})

const post = (who: TestUser, url: string, payload: object = {}) =>
  app.inject({ method: "POST", url: `/api/v1/invoices${url}`, headers: { cookie: who.cookie }, payload })
const cancelNeedsApproval = (isRequired: boolean) =>
  db.approvalRule.upsert({ where: { id: "INVOICE_CANCELLATIONS" }, create: { id: "INVOICE_CANCELLATIONS", isRequired }, update: { isRequired } })
// A sale is finalized once its item preparer is named.
const finalize = async (invoiceId: number) => {
  expect((await post(user, `/${invoiceId}/item-preparer`, { userId: viewer.id })).statusCode).toBe(200)
  return post(user, `/${invoiceId}/finalize`)
}
const line = (quantity: number, unitPrice = 900) => ({ productId, quantity, unitPrice })
const stock = async () => ({
  ...(await db.product.findUniqueOrThrow({ where: { id: productId }, select: { stockAvailable: true, stockCommitted: true } })),
  inMain: (await db.stockLevel.findUnique({ where: { productId_warehouseId: { productId, warehouseId: mainId } } }))?.onHand ?? 0,
})
const liveNote = (invoiceId: number) => db.deliveryNote.findFirstOrThrow({ where: { invoiceId, status: { not: "cancelled" } } })
const cancelNote = async (invoiceId: number) => {
  const note = await liveNote(invoiceId)
  return app.inject({ method: "POST", url: `/api/v1/delivery-notes/${note.id}/cancel`, headers: { cookie: user.cookie }, payload: { reason: "Test: wrong note" } })
}
// A quotation can be invoiced once: a cancelled invoice leaves it invoiceCreated, so each test that needs a new one makes one.
let quotations = 0
const confirmedQuotation = async () => {
  quotations += 1
  const quotation = await db.quotation.create({
    data: {
      quotationNumber: `TEST-QT-${stamp}-Q${quotations}`,
      salesOrderId: (await db.salesOrder.create({ data: { orderNumber: `TEST-SO-${stamp}-Q${quotations}`, branchId } })).id,
      customerId,
      salesManagerId: user.id,
      quotationDate: new Date(),
      status: "paymentConfirmed",
      grandTotal: 2000,
      branchId,
    },
  })
  return quotation.id
}
const finalizedInvoice = async () => {
  const draft = await post(user, "", { quotationId: await confirmedQuotation(), paymentMethod: "cash", dueDate: "2026-12-01", items: [line(2)] })
  const invoiceId = draft.json().id as number
  expect((await finalize(invoiceId)).statusCode).toBe(200)
  return invoiceId
}
const issueNote = async (invoiceId: number) => {
  const note = await liveNote(invoiceId)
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
    const res = await finalize(id)
    expect(res.statusCode).toBe(200)
    expect(res.json().invoiceNumber).toMatch(/^IN\d{2}[A-Z]{3}01\d{6}$/)
    expect(await stock()).toEqual({ stockAvailable: 3, stockCommitted: 2, inMain: 5 })
    expect(await checkStock([productId])).toEqual([])
    expect(res.json().deliveryNote).toMatchObject({ status: "draft", deliveryNoteNumber: expect.stringMatching(/^DN\d{2}[A-Z]{3}01\d{6}-draft$/) })
    expect((await db.deliveryNote.findFirstOrThrow({ where: { invoiceId: id } })).branchId).toBe(branchId) // the finalizer's
    const edit = await app.inject({ method: "PATCH", url: `/api/v1/invoices/${id}`, headers: { cookie: user.cookie }, payload: { notes: "x" } })
    expect(edit.json().error.code).toBe("INVOICE_NOT_DRAFT")
  })

  it("refuses to cancel a finalized invoice while its delivery note isn't cancelled", async () => {
    const res = await post(user, `/${id}/cancel`, { reason: "Test" })
    expect(res.statusCode).toBe(409)
    const { deliveryNoteNumber } = await liveNote(id)
    expect(res.json().error).toMatchObject({
      code: "DELIVERY_NOTE_NOT_CANCELLED",
      message: `Delivery note ${deliveryNoteNumber} has already been created. Cancel it before cancelling this invoice.`,
    })
    expect((await db.invoice.findUniqueOrThrow({ where: { id } })).status).toBe("finalized")
  })

  it("cancels a draft delivery note: nothing moves, the stock stays committed and the invoice stays finalized", async () => {
    const res = await cancelNote(id)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ status: "cancelled", cancelReason: "Test: wrong note", canceller: { id: user.id } })
    expect(await stock()).toEqual({ stockAvailable: 3, stockCommitted: 2, inMain: 5 })
    expect(await checkStock([productId])).toEqual([])
    expect((await db.invoice.findUniqueOrThrow({ where: { id } })).status).toBe("finalized")
  })

  it("makes a new delivery note for the invoice, only while it has none that is live", async () => {
    const res = await post(user, `/${id}/delivery-note`)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ status: "finalized", deliveryNote: { status: "draft" } })
    expect(await db.deliveryNote.count({ where: { invoiceId: id } })).toBe(2)
    expect((await post(user, `/${id}/delivery-note`)).json().error.code).toBe("DELIVERY_NOTE_EXISTS")
    expect(await stock()).toEqual({ stockAvailable: 3, stockCommitted: 2, inMain: 5 })
    expect((await cancelNote(id)).statusCode).toBe(200)
  })

  it("cancelling a finalized invoice needs INVOICES.CANCEL_FINALIZED too", async () => {
    const drafter = await signIn(app, ["INVOICES.VIEW", "INVOICES.CANCEL"])
    const res = await post(drafter, `/${id}/cancel`, { reason: "Test" })
    expect(res.statusCode).toBe(403)
    expect(res.json().error).toMatchObject({ code: "FORBIDDEN", details: { permission: "INVOICES.CANCEL_FINALIZED" } })
    expect((await db.invoice.findUniqueOrThrow({ where: { id } })).status).toBe("finalized")
  })

  it("cancels once the delivery note is cancelled: releases the stock and leaves the quotation invoiceCreated", async () => {
    const res = await post(user, `/${id}/cancel`, { reason: "Test" })
    expect(res.statusCode).toBe(200)
    expect(res.json().status).toBe("cancelledAfterFinalized")
    expect(await stock()).toEqual({ stockAvailable: 5, stockCommitted: 0, inMain: 5 })
    expect(await checkStock([productId])).toEqual([])
    expect((await db.quotation.findUniqueOrThrow({ where: { id: quotationId } })).status).toBe("invoiceCreated")
    expect((await post(user, "", { quotationId, paymentMethod: "cash", dueDate: "2026-12-01", items: [line(1)] })).json().error.code).toBe("INVOICE_EXISTS")
  })

  it("never cancels an issued delivery note, so its invoice can't be cancelled either", async () => {
    const invoiceId = await finalizedInvoice()
    const issued = await issueNote(invoiceId)
    expect(issued.json()).toMatchObject({ status: "issued", warehouseId: mainId })
    expect(await stock()).toEqual({ stockAvailable: 3, stockCommitted: 0, inMain: 3 })

    expect((await cancelNote(invoiceId)).json().error.code).toBe("DELIVERY_NOTE_MOVED_GOODS")
    expect((await post(user, `/${invoiceId}/cancel`, { reason: "Test" })).json().error.code).toBe("DELIVERY_NOTE_NOT_CANCELLED")
    expect(await stock()).toEqual({ stockAvailable: 3, stockCommitted: 0, inMain: 3 })
    expect(await checkStock([productId])).toEqual([])
    const kinds = await db.stockMovement.findMany({ where: { invoiceId }, orderBy: { id: "asc" }, select: { kind: true, warehouseId: true } })
    expect(kinds).toEqual([
      { kind: "committed", warehouseId: null },
      { kind: "issued", warehouseId: mainId },
    ])
  })

  it("never cancels a delivered note either", async () => {
    const invoiceId = await finalizedInvoice()
    const noteId = (await issueNote(invoiceId)).json().id
    const delivered = await app.inject({ method: "POST", url: `/api/v1/delivery-notes/${noteId}/delivered`, headers: { cookie: user.cookie } })
    expect(delivered.json().status).toBe("delivered")
    expect((await cancelNote(invoiceId)).json().error.code).toBe("DELIVERY_NOTE_MOVED_GOODS")
    expect(await stock()).toEqual({ stockAvailable: 1, stockCommitted: 0, inMain: 1 })
    expect(await checkStock([productId])).toEqual([])
  })
})

describe("item preparer and cancelling with approval", () => {
  let n = 0
  let requester: TestUser // may ask to cancel, not decide
  const draft = async () => {
    n += 1
    const quotation = await db.quotation.create({
      data: {
        quotationNumber: `TEST-QT-${stamp}-CXL${n}`,
        salesOrderId: (await db.salesOrder.create({ data: { orderNumber: `TEST-SO-${stamp}-CXL${n}`, branchId } })).id,
        customerId,
        salesManagerId: user.id,
        quotationDate: new Date(),
        status: "paymentConfirmed",
        grandTotal: 1000,
        branchId,
      },
    })
    const res = await post(user, "", { quotationId: quotation.id, paymentMethod: "cash", dueDate: "2026-12-31", items: [line(1)] })
    expect(res.statusCode).toBe(201)
    return res.json().id as number
  }
  const finalizedWithoutNote = async () => {
    const invoiceId = await draft()
    expect((await finalize(invoiceId)).statusCode).toBe(200)
    expect((await cancelNote(invoiceId)).statusCode).toBe(200)
    return invoiceId
  }
  const decisions = (invoiceId: number) =>
    db.approval.findMany({ where: { screen: "INVOICE_CANCELLATIONS", documentId: invoiceId }, orderBy: { id: "asc" }, select: { decision: true, isAutomatic: true, reason: true } })

  beforeAll(async () => {
    requester = await signIn(app, ["INVOICES.VIEW", "INVOICES.CANCEL"])
    // Most tests here finalize a sale and cancel its delivery note, which keeps the stock committed: they need more stock.
    await db.$transaction([
      db.stockLevel.update({ where: { productId_warehouseId: { productId, warehouseId: mainId } }, data: { onHand: { increment: 20 } } }),
      db.product.update({ where: { id: productId }, data: { stockAvailable: { increment: 20 } } }),
    ])
  })

  afterAll(() => cancelNeedsApproval(false))

  it("refuses to finalize a sale without its item preparer", async () => {
    const invoiceId = await draft()
    const res = await post(user, `/${invoiceId}/finalize`)
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe("ITEM_PREPARER_REQUIRED")
    expect((await db.invoice.findUniqueOrThrow({ where: { id: invoiceId } })).status).toBe("draft")
  })

  it("takes only a preparer from the dropdown, with INVOICES.SET_PREPARER", async () => {
    const invoiceId = await draft()
    expect((await post(user, `/${invoiceId}/item-preparer`, { userId: requester.id })).statusCode).toBe(400)
    expect((await post(requester, `/${invoiceId}/item-preparer`, { userId: viewer.id })).statusCode).toBe(403)
    const res = await post(user, `/${invoiceId}/item-preparer`, { userId: viewer.id })
    expect(res.json()).toMatchObject({ itemPreparerId: viewer.id, itemPreparer: { id: viewer.id } })
    const list = await app.inject({ method: "GET", url: "/api/v1/invoices/item-preparers", headers: { cookie: user.cookie } })
    expect(list.json().map((u: { id: string }) => u.id)).toEqual(expect.arrayContaining([user.id, viewer.id]))
  })

  it("is prepared once the preparer is named; changing its lines takes it back to draft", async () => {
    const invoiceId = await draft()
    expect((await post(user, `/${invoiceId}/item-preparer`, { userId: viewer.id })).json().status).toBe("prepared")
    const same = await app.inject({ method: "PATCH", url: `/api/v1/invoices/${invoiceId}`, headers: { cookie: user.cookie }, payload: { items: [line(1)] } })
    expect(same.json()).toMatchObject({ status: "prepared" })
    const edit = await app.inject({ method: "PATCH", url: `/api/v1/invoices/${invoiceId}`, headers: { cookie: user.cookie }, payload: { items: [line(2)] } })
    expect(edit.json()).toMatchObject({ status: "draft" })
    expect((await post(user, `/${invoiceId}/item-preparer`, { userId: viewer.id })).json().status).toBe("prepared")
  })

  it("makes a new delivery note only for a finalized sale with no cancel request, not imported", async () => {
    await cancelNeedsApproval(true)
    const notFinalized = await draft()
    expect((await post(user, `/${notFinalized}/delivery-note`)).json().error.code).toBe("INVOICE_NOT_FINALIZED")
    const imported = await finalizedWithoutNote()
    await db.invoice.update({ where: { id: imported }, data: { isImported: true } })
    expect((await post(user, `/${imported}/delivery-note`)).json().error.code).toBe("INVOICE_IMPORTED")
    const requested = await finalizedWithoutNote()
    await post(requester, `/${requested}/cancel`, { reason: "Duplicate" })
    expect((await post(user, `/${requested}/delivery-note`)).json().error.code).toBe("INVOICE_CANCEL_REQUESTED")
  })

  it("cancels a prepared invoice at once, even with approval on", async () => {
    await cancelNeedsApproval(true)
    const invoiceId = await draft()
    await post(user, `/${invoiceId}/item-preparer`, { userId: viewer.id })
    const res = await post(requester, `/${invoiceId}/cancel`, { reason: "Wrong customer" })
    expect(res.json()).toMatchObject({ status: "cancelledAfterPrepared", cancelRequestedAt: null })
  })

  it("needs a reason to cancel", async () => {
    const invoiceId = await draft()
    expect((await post(user, `/${invoiceId}/cancel`)).statusCode).toBe(400)
    expect((await post(user, `/${invoiceId}/cancel`, { reason: "  " })).statusCode).toBe(400)
  })

  it("cancels a draft at once, with no approval to record", async () => {
    await cancelNeedsApproval(true)
    const invoiceId = await draft()
    const res = await post(requester, `/${invoiceId}/cancel`, { reason: "Customer changed their mind" })
    expect(res.json()).toMatchObject({ status: "cancelled", cancelReason: "Customer changed their mind", cancelRequestedAt: null, canceller: { id: requester.id } })
    expect(res.json().cancelApprovals).toEqual([])
  })

  it("cancels a finalized one at once when approval is off: keeps the reason and records an automatic approval", async () => {
    await cancelNeedsApproval(false)
    const invoiceId = await finalizedWithoutNote()
    const res = await post(user, `/${invoiceId}/cancel`, { reason: "Customer changed their mind" })
    expect(res.json()).toMatchObject({ status: "cancelledAfterFinalized", cancelReason: "Customer changed their mind", cancelRequestedAt: null, canceller: { id: user.id } })
    expect(res.json().cancelApprovals).toMatchObject([{ decision: "approved", isAutomatic: true }])
  })

  it("with approval on, asking changes nothing but the request, and blocks a new delivery note meanwhile", async () => {
    await cancelNeedsApproval(true)
    const invoiceId = await finalizedWithoutNote()
    const before = await stock()
    const res = await post(requester, `/${invoiceId}/cancel`, { reason: "Wrong customer" })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ status: "finalized", cancelReason: "Wrong customer", cancelRequestedBy: requester.id, cancelRequester: { id: requester.id } })
    expect(await stock()).toEqual(before)
    expect((await post(user, `/${invoiceId}/cancel`, { reason: "Again" })).json().error.code).toBe("INVOICE_CANCEL_REQUESTED")
    expect((await post(user, `/${invoiceId}/delivery-note`)).json().error.code).toBe("INVOICE_CANCEL_REQUESTED")

    const waiting = await app.inject({ method: "GET", url: "/api/v1/invoices?cancelRequested=true", headers: { cookie: user.cookie } })
    expect(waiting.json().data.map((row: { id: number }) => row.id)).toContain(invoiceId)
  })

  it("lets only the one who asked withdraw; the invoice stays as it was", async () => {
    await cancelNeedsApproval(true)
    const invoiceId = await finalizedWithoutNote()
    await post(requester, `/${invoiceId}/cancel`, { reason: "Duplicate" })
    expect((await post(user, `/${invoiceId}/cancel/withdraw`)).json().error.code).toBe("NOT_CANCEL_REQUESTER")
    const res = await post(requester, `/${invoiceId}/cancel/withdraw`)
    expect(res.json()).toMatchObject({ status: "finalized", cancelReason: null, cancelRequestedBy: null, cancelRequestedAt: null })
    // The request and who took it back stay in the history.
    expect(res.json().cancelApprovals).toMatchObject([
      { decision: "requested", reason: "Duplicate", creator: { id: requester.id } },
      { decision: "withdrawn", reason: null, creator: { id: requester.id } },
    ])
    expect((await post(requester, `/${invoiceId}/cancel/withdraw`)).json().error.code).toBe("NO_CANCEL_REQUEST")
  })

  it("rejects with a reason (INVOICES.REJECT_CANCEL): the request is cleared, its reason kept in the history", async () => {
    await cancelNeedsApproval(true)
    const invoiceId = await finalizedWithoutNote()
    await post(requester, `/${invoiceId}/cancel`, { reason: "Duplicate" })
    expect((await post(requester, `/${invoiceId}/cancel/reject`, { reason: "No" })).statusCode).toBe(403)
    expect((await post(user, `/${invoiceId}/cancel/reject`)).statusCode).toBe(400)
    const res = await post(user, `/${invoiceId}/cancel/reject`, { reason: "It is not a duplicate" })
    expect(res.json()).toMatchObject({ status: "finalized", cancelRequestedAt: null, cancelReason: null })
    expect(res.json().cancelApprovals).toMatchObject([
      { decision: "requested", reason: "Duplicate", isAutomatic: false, creator: { id: requester.id } },
      { decision: "rejected", reason: "It is not a duplicate", isAutomatic: false, creator: { id: user.id } },
    ])
  })

  it("approving a finalized one cancels it with the request's reason, and needs INVOICES.CANCEL_FINALIZED", async () => {
    await cancelNeedsApproval(true)
    const invoiceId = await draft()
    expect((await finalize(invoiceId)).statusCode).toBe(200)
    const committed = await stock()
    expect((await post(requester, `/${invoiceId}/cancel`, { reason: "Price was wrong" })).json().error.code).toBe("DELIVERY_NOTE_NOT_CANCELLED")
    expect((await cancelNote(invoiceId)).statusCode).toBe(200)
    // Asking doesn't need CANCEL_FINALIZED, and moves nothing.
    expect((await post(requester, `/${invoiceId}/cancel`, { reason: "Price was wrong" })).json()).toMatchObject({ status: "finalized" })
    expect(await stock()).toEqual(committed)

    expect((await post(requester, `/${invoiceId}/cancel/approve`)).statusCode).toBe(403)
    const approverOfDrafts = await signIn(app, ["INVOICES.VIEW", "INVOICES.APPROVE_CANCEL"])
    const refused = await post(approverOfDrafts, `/${invoiceId}/cancel/approve`)
    expect(refused.json().error).toMatchObject({ code: "FORBIDDEN", details: { permission: "INVOICES.CANCEL_FINALIZED" } })

    const res = await post(user, `/${invoiceId}/cancel/approve`)
    expect(res.json()).toMatchObject({ status: "cancelledAfterFinalized", cancelReason: "Price was wrong", cancelRequestedBy: requester.id, canceller: { id: user.id } })
    expect(await stock()).toEqual({ ...committed, stockAvailable: committed.stockAvailable + 1, stockCommitted: committed.stockCommitted - 1 })
    expect(await checkStock([productId])).toEqual([])
    expect(await decisions(invoiceId)).toEqual([
      { decision: "requested", isAutomatic: false, reason: "Price was wrong" },
      { decision: "approved", isAutomatic: false, reason: null },
    ])
    expect((await post(user, `/${invoiceId}/cancel/approve`)).json().error.code).toBe("INVOICE_CANCELLED")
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

  it("refuses to prepare before every unit is scanned", async () => {
    const res = await post(user, `/${id}/item-preparer`, { userId: viewer.id })
    expect(res.statusCode).toBe(409)
    expect(res.json().error).toMatchObject({ code: "SERIALS_MISSING", details: { lines: [{ quantity: 2, scanned: 0 }] } })
  })

  it("scans a unit by its serial, ignoring case, and refuses it twice or an unknown code", async () => {
    const res = await scan(serial(1).toLowerCase())
    expect(res.json()).toEqual({ added: [{ serialItemId: expect.any(Number), serialNumber: serial(1), sku: `TEST-${stamp}-SN` }], skipped: 0, isNew: false })
    expect((await scan(serial(1))).json().error.code).toBe("SERIAL_NOT_AVAILABLE")
    expect((await scan("TEST-NOPE")).json().error.code).toBe("SERIAL_NOT_FOUND")
  })

  it("refuses a new serial while every unit in stock has one", async () => {
    const res = await post(user, `/${id}/serials/scan`, { code: `TEST-NEW-${stamp}`, warehouseId: mainId, newSerialProductId: serialProductId })
    expect(res.statusCode).toBe(409)
    expect(res.json().error).toMatchObject({ code: "NO_STOCK_WITHOUT_SERIAL", details: { withoutSerial: 0 } })
    expect(await db.serialItem.count({ where: { serialNumber: `TEST-NEW-${stamp}` } })).toBe(0)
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
    const res = await finalize(id)
    expect(res.statusCode).toBe(200)
    expect(res.json().items[0].warrantyEndsAt).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(res.json().serialPicks.map((pick: { serialItem: { serialNumber: string } }) => pick.serialItem.serialNumber)).toEqual([serial(1), serial(3)])
    const units = await db.serialItem.findMany({ where: { productId: serialProductId }, orderBy: { serialNumber: "asc" } })
    expect(units.map((unit) => [unit.status, unit.invoiceId, unit.warehouseId])).toEqual([["sold", id, mainId], ["inStock", null, mainId], ["sold", id, mainId]])
    expect((await db.product.findUniqueOrThrow({ where: { id: serialProductId } })).stockAvailable).toBe(1)
    expect(await checkStock([serialProductId])).toEqual([])
  })

  it("cancels: the units go back into stock", async () => {
    expect((await cancelNote(id)).statusCode).toBe(200)
    const res = await post(user, `/${id}/cancel`, { reason: "Test" })
    expect(res.json().serialPicks).toEqual([])
    expect(await db.serialItem.count({ where: { productId: serialProductId, status: "inStock", warehouseId: mainId } })).toBe(3)
    expect((await db.product.findUniqueOrThrow({ where: { id: serialProductId } })).stockAvailable).toBe(3)
    expect(await checkStock([serialProductId])).toEqual([])
  })
})

describe("new serial numbers scanned on an invoice", () => {
  let categoryId: string
  const newSerial = (n: number) => `TEST-NEWSN-${stamp}-${n}`

  beforeAll(async () => {
    categoryId = (await db.product.findUniqueOrThrow({ where: { id: productId }, select: { categoryId: true } })).categoryId
  })

  async function productWithStock(suffix: string, trackingType: "serial" | "quantity", inStock: number) {
    const id = (await db.product.create({ data: { sku: `TEST-${stamp}-${suffix}`, title: suffix, categoryId, warrantyMonths: 12, trackingType, price: 100 } })).id
    await putStockInMain(id, inStock)
    return id
  }

  async function draftFor(product: string, quantity: number) {
    const quotation = await db.quotation.create({
      data: {
        quotationNumber: `TEST-QT-${stamp}-${product}`,
        salesOrderId: (await db.salesOrder.create({ data: { orderNumber: `TEST-SO-${stamp}-${product}`, branchId } })).id,
        customerId,
        salesManagerId: user.id,
        quotationDate: new Date(),
        status: "paymentConfirmed",
        grandTotal: 100 * quantity,
        branchId,
      },
    })
    const draft = await post(user, "", { quotationId: quotation.id, paymentMethod: "cash", dueDate: "2026-12-31", items: [{ productId: product, quantity, unitPrice: 100 }] })
    expect(draft.statusCode).toBe(201)
    return draft.json().id as number
  }

  it("registers a serial the system doesn't know, only for stock that has none", async () => {
    // 3 in stock, 1 with a serial: 2 can still get a new one.
    const product = await productWithStock("NEW", "serial", 3)
    await db.serialItem.create({ data: { productId: product, serialNumber: `TEST-KNOWN-${stamp}`, warehouseId: mainId } })
    const invoiceId = await draftFor(product, 3)
    const scanNew = (code: string) => post(user, `/${invoiceId}/serials/scan`, { code, warehouseId: mainId, newSerialProductId: product })

    expect((await post(user, `/${invoiceId}/serials/scan`, { code: newSerial(1), warehouseId: mainId })).json().error.code).toBe("SERIAL_NOT_FOUND")
    expect((await scanNew(newSerial(1))).json()).toMatchObject({ added: [{ serialNumber: newSerial(1) }], isNew: true })
    expect((await scanNew(newSerial(2))).json()).toMatchObject({ added: [{ serialNumber: newSerial(2) }], isNew: true })
    const refused = await scanNew(newSerial(3))
    expect(refused.json().error).toMatchObject({ code: "NO_STOCK_WITHOUT_SERIAL", details: { withoutSerial: 0 } })

    const unit = await db.serialItem.findFirstOrThrow({ where: { serialNumber: newSerial(1) }, include: { movements: true } })
    expect(unit).toMatchObject({ status: "inStock", warehouseId: mainId, movements: [{ toStatus: "inStock", remarks: expect.stringMatching(/^New serial scanned on /) }] })
    // Stock doesn't change: the new serial is one of the units already counted.
    expect((await db.product.findUniqueOrThrow({ where: { id: product } })).stockAvailable).toBe(3)

    expect((await post(user, `/${invoiceId}/serials/scan`, { code: `TEST-KNOWN-${stamp}`, warehouseId: mainId })).json().isNew).toBe(false)
    expect((await finalize(invoiceId)).statusCode).toBe(200)
    expect(await db.serialItem.count({ where: { productId: product, status: "sold", invoiceId } })).toBe(3)
    expect(await checkStock([product])).toEqual([])

    // Issuing the delivery note takes the units out with the goods: they are no longer with the company.
    expect((await issueNote(invoiceId)).statusCode).toBe(200)
    expect(await db.serialItem.count({ where: { productId: product, invoiceId, warehouseId: null } })).toBe(3)
    expect(await checkStock([product])).toEqual([])
  })

  it("finalizes a quantity line with or without serials, keeping any scanned", async () => {
    const product = await productWithStock("QTY", "quantity", 2)
    const invoiceId = await draftFor(product, 2)
    const scanned = await post(user, `/${invoiceId}/serials/scan`, { code: newSerial(9), warehouseId: mainId, newSerialProductId: product })
    expect(scanned.json()).toMatchObject({ added: [{ serialNumber: newSerial(9) }], isNew: true })

    const res = await finalize(invoiceId)
    expect(res.statusCode).toBe(200)
    expect(res.json().items[0].trackingType).toBe("quantity")
    expect(await db.serialItem.findFirstOrThrow({ where: { serialNumber: newSerial(9) } })).toMatchObject({ status: "sold", invoiceId })
    expect((await db.product.findUniqueOrThrow({ where: { id: product } })).stockAvailable).toBe(0)
    expect(await checkStock([product])).toEqual([])
  })

  it("sells a quantity line without scans only out of the stock that has no serial number", async () => {
    // 2 in stock, 1 of them with a serial: selling both needs that unit scanned.
    const product = await productWithStock("ONLYSN", "quantity", 2)
    await db.serialItem.create({ data: { productId: product, serialNumber: newSerial(20), warehouseId: mainId } })
    const invoiceId = await draftFor(product, 2)
    const refused = await finalize(invoiceId)
    expect(refused.statusCode).toBe(409)
    expect(refused.json().error).toMatchObject({ code: "SERIALS_NEEDED", details: { short: 1 } })
    expect((await db.product.findUniqueOrThrow({ where: { id: product } })).stockCommitted).toBe(0)

    expect((await post(user, `/${invoiceId}/serials/scan`, { code: newSerial(20), warehouseId: mainId })).statusCode).toBe(200)
    expect((await finalize(invoiceId)).statusCode).toBe(200)
    expect(await checkStock([product])).toEqual([])
  })

  it("issues from another warehouse than the units were scanned in (a unit's warehouse is only where it was last seen)", async () => {
    const product = await productWithStock("MOVED", "serial", 1)
    await db.serialItem.create({ data: { productId: product, serialNumber: newSerial(30), warehouseId: mainId } })
    const invoiceId = await draftFor(product, 1)
    expect((await post(user, `/${invoiceId}/serials/scan`, { code: newSerial(30), warehouseId: mainId })).statusCode).toBe(200)
    expect((await finalize(invoiceId)).statusCode).toBe(200)
    // The goods have since moved to Replacement (as a stock transfer would move them).
    const replacementId = await replacementWarehouseId()
    await db.stockLevel.update({ where: { productId_warehouseId: { productId: product, warehouseId: mainId } }, data: { onHand: 0 } })
    await db.stockLevel.create({ data: { productId: product, warehouseId: replacementId, onHand: 1 } })

    const note = await db.deliveryNote.findFirstOrThrow({ where: { invoiceId } })
    const set = (action: "verifier" | "issuer", payload: object) =>
      app.inject({ method: "POST", url: `/api/v1/delivery-notes/${note.id}/${action}`, headers: { cookie: user.cookie }, payload })
    expect((await set("verifier", { userId: user.id, warehouseId: replacementId })).statusCode).toBe(200)
    expect((await set("issuer", { userId: viewer.id })).statusCode).toBe(200)
    expect(await db.serialItem.findFirstOrThrow({ where: { serialNumber: newSerial(30) } })).toMatchObject({ status: "sold", warehouseId: null })
    expect(await checkStock([product])).toEqual([])
  })

  it("refuses a pallet number as a new serial", async () => {
    const product = await productWithStock("PALLET", "serial", 1)
    const invoiceId = await draftFor(product, 1)
    const res = await post(user, `/${invoiceId}/serials/scan`, { code: `TEST-PAL-${stamp}`, warehouseId: mainId, newSerialProductId: product })
    expect(res.json().error.code).toBe("SERIAL_NUMBERS_TAKEN")
  })

  it("keeps a draft's tracking type when the product's changes", async () => {
    const product = await productWithStock("SWITCH", "serial", 1)
    const invoiceId = await draftFor(product, 1)
    await db.product.update({ where: { id: product }, data: { trackingType: "quantity" } })
    const refused = await post(user, `/${invoiceId}/item-preparer`, { userId: viewer.id })
    expect(refused.json().error.code).toBe("SERIALS_MISSING")
  })
})
