import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { App } from "#app.js"
import { db } from "#core/db.js"
import { cleanupTestUsers, keepUserDropdown, mainWarehouseId, pickDropdownUsers, putStockInMain, signIn, startApp, type TestUser } from "#test/helpers.js"

// Uses ERP-DB like every integration test, and uses up this month's repair received note, repair and invoice numbers.
// It changes the TECHNICIAN dropdown; afterAll puts it back. One repair job of a non-GP item, completed, then invoiced
// (docs/plans/after-sales.md D22): the invoice's amounts, its guards, confirming, finalize and cancel, and that no
// stock moves.

let app: App
let user: TestUser // every repair job and repair invoice permission, and a technician
let viewer: TestUser // can only view repair invoices
let clerk: TestUser // edits draft repair invoices, without the guard CHANGE_PRICES (D27)
let mainId: number
let customerId: string
let partId: string // counted, 5 in Main, price 1234.57, 6 months' warranty
let noteId: number
let repairId: number
let invoiceId: number
let restoreTechnicians: () => Promise<void>
const stamp = Date.now()

beforeAll(async () => {
  app = await startApp()
  user = await signIn(app, [
    "REPAIR_RECEIVED_NOTES.VIEW",
    "REPAIR_RECEIVED_NOTES.CREATE",
    "REPAIR_RECEIVED_NOTES.CONFIRM",
    "REPAIR_RECEIVED_NOTES.CANCEL",
    "REPAIRS.VIEW",
    "REPAIRS.CREATE",
    "REPAIRS.COMPLETE",
    "REPAIRS.REOPEN",
    "REPAIR_INVOICES.VIEW",
    "REPAIR_INVOICES.CREATE",
    "REPAIR_INVOICES.EDIT",
    "REPAIR_INVOICES.CHANGE_PRICES",
    "REPAIR_INVOICES.CONFIRM_PAYMENT",
    "REPAIR_INVOICES.CONFIRM_CREDIT",
    "REPAIR_INVOICES.UNDO_CONFIRMATION",
    "REPAIR_INVOICES.FINALIZE",
    "REPAIR_INVOICES.CANCEL",
    "INVOICES.VIEW",
    "INVOICES.FINALIZE",
  ])
  viewer = await signIn(app, ["REPAIR_INVOICES.VIEW"])
  clerk = await signIn(app, ["REPAIR_INVOICES.VIEW", "REPAIR_INVOICES.EDIT"])
  restoreTechnicians = await keepUserDropdown("TECHNICIAN")
  await pickDropdownUsers("TECHNICIAN", [user.id])
  mainId = await mainWarehouseId()

  customerId = (await db.customer.create({ data: { code: `TEST-${stamp}`, type: "B2C", name: `Test Customer ${stamp}`, country: "LKA" } })).id
  const categoryId = (await db.category.create({ data: { name: `TEST-${stamp}` } })).id
  partId = (
    await db.product.create({ data: { sku: `TEST-${stamp}-P`, title: `Spare part ${stamp}`, categoryId, warrantyMonths: 6, trackingType: "quantity", price: "1234.57" } })
  ).id
  await putStockInMain(partId, 5)

  const note = await call("POST", "/repair-received-notes", {
    isNonGp: true,
    customerName: `Nimal ${stamp}`,
    customerPhone: "0771234567",
    receivedById: user.id,
    items: [{ model: `Inverter ${stamp}` }],
  })
  noteId = note.json().id
  await call("POST", `/repair-received-notes/${noteId}/confirm`)
  const repair = await call("POST", "/repairs", {
    repairReceivedNoteId: noteId,
    technicianId: user.id,
    serviceCharge: 2500.5,
    parts: [{ productId: partId, warehouseId: mainId, quantity: 2 }],
  })
  repairId = repair.json().id
})

afterAll(async () => {
  await db.invoiceItem.deleteMany({ where: { invoice: { repairId } } })
  await db.invoice.deleteMany({ where: { repairId } })
  await db.repairPart.deleteMany({ where: { repairId } })
  await db.repairJobEvent.deleteMany({ where: { repairReceivedNoteId: noteId } })
  await db.repair.deleteMany({ where: { id: repairId } })
  await db.repairReceivedNoteItem.deleteMany({ where: { repairReceivedNoteId: noteId } })
  await db.repairReceivedNote.deleteMany({ where: { id: noteId } })
  await db.stockMovement.deleteMany({ where: { productId: partId } })
  await db.stockLevel.deleteMany({ where: { productId: partId } })
  await db.product.deleteMany({ where: { id: partId } })
  await db.category.deleteMany({ where: { name: `TEST-${stamp}` } })
  await db.customer.deleteMany({ where: { id: customerId } })
  await restoreTechnicians()
  await cleanupTestUsers()
  await app.close()
})

function call(method: "GET" | "POST" | "PATCH", url: string, payload?: object, who = user) {
  return app.inject({ method, url: `/api/v1${url}`, headers: { cookie: who.cookie }, ...(payload && { payload }) })
}

/** The part's figures: available, committed, and on hand in Main. */
async function stock() {
  const product = await db.product.findUniqueOrThrow({ where: { id: partId }, select: { stockAvailable: true, stockCommitted: true } })
  const level = await db.stockLevel.findUnique({ where: { productId_warehouseId: { productId: partId, warehouseId: mainId } } })
  return { available: product.stockAvailable, committed: product.stockCommitted, onHand: level?.onHand ?? 0 }
}

const statuses = async () => {
  const repair = await db.repair.findUniqueOrThrow({ where: { id: repairId }, select: { status: true, repairReceivedNote: { select: { status: true } } } })
  return { repair: repair.status, note: repair.repairReceivedNote.status }
}

describe("a repair invoice's life", () => {
  it("is made only for a completed repair", async () => {
    const res = await call("POST", "/repair-invoices", { repairId, customerId, paymentMethod: "cash" })
    expect(res.json().error.code).toBe("REPAIR_STATUS")
    expect((await call("POST", `/repairs/${repairId}/complete`)).statusCode).toBe(200)
  })

  it("needs a customer record for a non-GP item, the payment method, and its own permission", async () => {
    expect((await call("POST", "/repair-invoices", { repairId, paymentMethod: "cash" })).statusCode).toBe(400)
    expect((await call("POST", "/repair-invoices", { repairId, customerId })).statusCode).toBe(400)
    expect((await call("POST", "/repair-invoices", { repairId, customerId, paymentMethod: "cash" }, viewer)).statusCode).toBe(403)
  })

  it("bills the parts at the product's price and the repair's charge, each with VAT, and moves no stock", async () => {
    const before = await stock()
    const res = await call("POST", "/repair-invoices", { repairId, customerId, paymentMethod: "cash" })
    expect(res.statusCode).toBe(201)
    const invoice = res.json()
    invoiceId = invoice.id
    expect(invoice).toMatchObject({
      status: "draft",
      repairId,
      customerId,
      serviceCharge: 2500.5,
      // Part: 2 × 1234.57 = 2469.14 + VAT 444.45. Charge: 2500.50 + VAT 450.09 (VAT 18%, the settings' rate).
      subtotal: 4969.64,
      discountTotal: 0,
      taxTotal: 894.54,
      grandTotal: 5864.18,
    })
    expect(invoice.items).toMatchObject([{ productId: partId, quantity: 2, unitPrice: 1234.57, discountAmount: 0, lineTotal: 2913.59 }])
    expect(await stock()).toEqual(before)
    expect(await statuses()).toEqual({ repair: "completed", note: "repairCompleted" })
    const row = await db.invoice.findUniqueOrThrow({ where: { id: invoiceId }, select: { type: true, salesOrderId: true, salesManagerId: true } })
    expect(row).toEqual({ type: "service", salesOrderId: null, salesManagerId: user.id })
  })

  it("is one per repair, and keeps the repair from being reopened or its job cancelled", async () => {
    expect((await call("POST", "/repair-invoices", { repairId, customerId, paymentMethod: "cash" })).json().error.code).toBe("REPAIR_INVOICE_EXISTS")
    expect((await call("POST", `/repairs/${repairId}/reopen`, { reason: "Wrong part" })).json().error.code).toBe("REPAIR_INVOICED")
    expect((await call("POST", `/repair-received-notes/${noteId}/cancel`, { reason: "Customer left" })).json().error.code).toBe("REPAIR_INVOICED")
  })

  it("isn't a sales invoice: the invoice routes leave it out or refuse it", async () => {
    expect((await call("GET", `/invoices/${invoiceId}`)).json().error.code).toBe("REPAIR_INVOICE")
    expect((await call("GET", `/invoices/by-ids?ids=${invoiceId}`)).json()).toEqual([])
    expect((await call("POST", `/invoices/${invoiceId}/finalize`)).json().error.code).toBe("REPAIR_INVOICE")
  })

  it("changes prices only with CHANGE_PRICES (D27); sending the prices it has is no change", async () => {
    for (const body of [{ prices: [{ productId: partId, unitPrice: 0 }] }, { serviceCharge: 1000 }]) {
      const res = await call("PATCH", `/repair-invoices/${invoiceId}`, body, clerk)
      expect(res.statusCode).toBe(403)
      expect(res.json().error.details).toEqual({ permission: "REPAIR_INVOICES.CHANGE_PRICES" })
    }
    const same = await call("PATCH", `/repair-invoices/${invoiceId}`, { prices: [{ productId: partId, unitPrice: 1234.57 }], serviceCharge: 2500.5 }, clerk)
    expect(same.json()).toMatchObject({ serviceCharge: 2500.5, grandTotal: 5864.18 })
  })

  it("reprices a draft: a part's price sent, the others kept, the charge changed", async () => {
    const res = await call("PATCH", `/repair-invoices/${invoiceId}`, { prices: [{ productId: partId, unitPrice: 0 }], serviceCharge: 1000 })
    expect(res.json()).toMatchObject({ serviceCharge: 1000, subtotal: 1000, taxTotal: 180, grandTotal: 1180 })
    const strange = await call("PATCH", `/repair-invoices/${invoiceId}`, { prices: [{ productId: "PROD999999", unitPrice: 1 }] })
    expect(strange.statusCode).toBe(400)
    expect((await call("PATCH", `/repair-invoices/${invoiceId}`, { notes: "Paid in cash" })).json()).toMatchObject({ grandTotal: 1180, notes: "Paid in cash" })
  })

  it("is confirmed before it is finalized, with a confirmation that fits its payment method", async () => {
    expect((await call("POST", `/repair-invoices/${invoiceId}/finalize`)).json().error.code).toBe("REPAIR_INVOICE_STATUS")
    expect((await call("POST", `/repair-invoices/${invoiceId}/confirm-credit`)).json().error.code).toBe("CONFIRMATION_MISMATCH")
    expect((await call("POST", `/repair-invoices/${invoiceId}/confirm-payment`, undefined, viewer)).statusCode).toBe(403)

    const confirmed = await call("POST", `/repair-invoices/${invoiceId}/confirm-payment`)
    expect(confirmed.json()).toMatchObject({ status: "paymentConfirmed", confirmedBy: user.id, confirmer: { id: user.id } })
    expect((await call("PATCH", `/repair-invoices/${invoiceId}`, { notes: "x" })).json().error.code).toBe("REPAIR_INVOICE_STATUS")
    expect((await call("POST", `/repair-invoices/${invoiceId}/confirm-payment`)).json().error.code).toBe("REPAIR_INVOICE_STATUS")
    expect((await call("POST", `/repair-received-notes/${noteId}/cancel`, { reason: "x" })).json().error.code).toBe("REPAIR_INVOICED")

    const undone = await call("POST", `/repair-invoices/${invoiceId}/undo-confirmation`)
    expect(undone.json()).toMatchObject({ status: "draft", confirmedBy: null, confirmedAt: null })
    expect((await call("POST", `/repair-invoices/${invoiceId}/undo-confirmation`)).json().error.code).toBe("REPAIR_INVOICE_STATUS")

    // Credit needs the Credit method, set on the draft.
    await call("PATCH", `/repair-invoices/${invoiceId}`, { paymentMethod: "credit" })
    expect((await call("POST", `/repair-invoices/${invoiceId}/confirm-payment`)).json().error.code).toBe("CONFIRMATION_MISMATCH")
    expect((await call("POST", `/repair-invoices/${invoiceId}/confirm-credit`)).json().status).toBe("creditConfirmed")
    expect(await statuses()).toEqual({ repair: "completed", note: "repairCompleted" })
  })

  it("finalizes: numbered, the part's warranty starts, the job is issued, no stock moves", async () => {
    const before = await stock()
    const res = await call("POST", `/repair-invoices/${invoiceId}/finalize`)
    expect(res.statusCode).toBe(200)
    expect(res.json().invoiceNumber).toMatch(/^IN\d{2}[A-Z]{3}\d+$/)
    expect(res.json().items[0].warrantyEndsAt).not.toBeNull()
    expect(await statuses()).toEqual({ repair: "issued", note: "issued" })
    expect(await stock()).toEqual(before)
    expect(res.json().confirmedBy).toBe(user.id)
    expect((await call("PATCH", `/repair-invoices/${invoiceId}`, { notes: "x" })).json().error.code).toBe("REPAIR_INVOICE_STATUS")
    expect((await call("POST", `/repair-received-notes/${noteId}/cancel`, { reason: "x" })).json().error.code).toBe("REPAIR_RECEIVED_NOTE_STATUS")
  })

  it("is cancelled with a reason, taking the job back to completed so it can be invoiced again", async () => {
    expect((await call("POST", `/repair-invoices/${invoiceId}/cancel`, {})).statusCode).toBe(400)
    const res = await call("POST", `/repair-invoices/${invoiceId}/cancel`, { reason: "Wrong customer" })
    expect(res.json().status).toBe("cancelledAfterFinalized")
    expect(await statuses()).toEqual({ repair: "completed", note: "repairCompleted" })
    const again = await call("POST", "/repair-invoices", { repairId, customerId, paymentMethod: "cash" })
    expect(again.statusCode).toBe(201)
    // A confirmed one is cancelled like a draft, and keeps who confirmed it.
    expect((await call("POST", `/repair-invoices/${again.json().id}/confirm-payment`)).statusCode).toBe(200)
    const cancelled = await call("POST", `/repair-invoices/${again.json().id}/cancel`, { reason: "Test done" })
    expect(cancelled.json()).toMatchObject({ status: "cancelled", confirmedBy: user.id })
  })

  it("keeps every step in the job's history and lists the invoices on the repair", async () => {
    const actions = (await db.repairJobEvent.findMany({ where: { repairReceivedNoteId: noteId }, orderBy: { id: "asc" }, select: { action: true } })).map((e) => e.action)
    expect(actions.slice(-9)).toEqual([
      "invoiceCreated",
      "paymentConfirmed",
      "confirmationUndone",
      "creditConfirmed",
      "issued",
      "invoiceCancelled",
      "invoiceCreated",
      "paymentConfirmed",
      "invoiceCancelled",
    ])
    const repair = (await call("GET", `/repairs/${repairId}`)).json()
    expect(repair.invoices.map((invoice: { status: string }) => invoice.status)).toEqual(["cancelled", "cancelledAfterFinalized"])
    const list = (await call("GET", `/repair-invoices?q=${encodeURIComponent(`TEST-${stamp}`)}`, undefined, viewer)).json()
    expect(list.total).toBe(2)
  })
})
