import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { App } from "#app.js"
import { db } from "#core/db.js"
import {
  cleanupTestUsers,
  keepUserDropdown,
  mainBranchId,
  mainWarehouseId,
  pickDropdownUsers,
  signIn,
  startApp,
  type TestUser,
} from "#test/helpers.js"

// Uses ERP-DB like every integration test, and uses up a delivery note number. The note is made here directly; that
// finalizing an invoice makes one is checked in invoices.int.test.ts.

let app: App
let user: TestUser // every delivery note permission; in both dropdowns
let other: TestUser // in both dropdowns
let viewer: TestUser
let customerId: string
let noteId: number
let smallNoteId: number // issued from smallId
let draftOnlyId: number // stays a draft
let mainId: number // the Main warehouse
let smallId: number // a test warehouse one person runs: separateVerifierAndIssuer off
let restoreVerifiers: () => Promise<void>
let restoreIssuers: () => Promise<void>
const stamp = Date.now()

beforeAll(async () => {
  app = await startApp()
  user = await signIn(app, [
    "DELIVERY_NOTES.VIEW",
    "DELIVERY_NOTES.SET_VERIFIER",
    "DELIVERY_NOTES.SET_ISSUER",
    "DELIVERY_NOTES.SET_DISPATCH",
    "DELIVERY_NOTES.CONFIRM_DELIVERED",
    "DELIVERY_NOTES.CANCEL",
  ])
  other = await signIn(app, [])
  viewer = await signIn(app, ["DELIVERY_NOTES.VIEW"])
  // This file changes the real ITEM_VERIFIER and ITEM_ISSUER dropdowns; afterAll puts them back.
  restoreVerifiers = await keepUserDropdown("ITEM_VERIFIER")
  restoreIssuers = await keepUserDropdown("ITEM_ISSUER")
  for (const code of ["ITEM_VERIFIER", "ITEM_ISSUER"]) await pickDropdownUsers(code, [user.id, other.id])
  customerId = (await db.customer.create({ data: { code: `TEST-${stamp}`, type: "B2B", name: `Test Customer ${stamp}`, country: "LKA" } })).id
  const branchId = await mainBranchId()
  // A finalized invoice with no lines and its draft note.
  const draftNote = async (suffix: string) => {
    const invoice = await db.invoice.create({
      data: {
        draftNumber: `TEST-${stamp}${suffix}-draft`,
        invoiceNumber: `TEST-${stamp}${suffix}`,
        status: "finalized",
        finalizedAt: new Date(),
        salesOrderId: (await db.salesOrder.create({ data: { orderNumber: `TEST-SO-${stamp}${suffix}`, branchId } })).id,
        customerId,
        salesManagerId: user.id,
        dueDate: new Date(),
        branchId,
      },
    })
    return (await db.deliveryNote.create({ data: { deliveryNoteNumber: `TEST-DN-${stamp}${suffix}-draft`, invoiceId: invoice.id, branchId } })).id
  }
  noteId = await draftNote("")
  smallNoteId = await draftNote("-S")
  draftOnlyId = await draftNote("-D")
  mainId = await mainWarehouseId()
  smallId = (await db.warehouse.create({ data: { name: `TEST-WH-${stamp}`, separateVerifierAndIssuer: false } })).id
})

afterAll(async () => {
  const orders = await db.salesOrder.findMany({ where: { invoices: { some: { customerId } } }, select: { id: true } })
  await db.deliveryNote.deleteMany({ where: { invoice: { customerId } } })
  await db.invoice.deleteMany({ where: { customerId } })
  await db.salesOrder.deleteMany({ where: { id: { in: orders.map((o) => o.id) } } })
  await db.customer.deleteMany({ where: { code: `TEST-${stamp}` } })
  await db.warehouse.deleteMany({ where: { id: smallId } })
  await restoreVerifiers()
  await restoreIssuers()
  await cleanupTestUsers()
  await app.close()
})

// The verifier also picks the warehouse (Main here; the invoice has no lines, so any warehouse holds its goods).
const post = (who: TestUser, action: "verifier" | "issuer", userId: string, warehouseId = mainId, id = noteId) =>
  app.inject({
    method: "POST",
    url: `/api/v1/delivery-notes/${id}/${action}`,
    headers: { cookie: who.cookie },
    payload: action === "verifier" ? { userId, warehouseId } : { userId },
  })

describe("delivery notes", () => {
  it("shows the draft with its invoice and customer", async () => {
    const res = await app.inject({ url: `/api/v1/delivery-notes/${noteId}`, headers: { cookie: viewer.cookie } })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ status: "draft", itemVerifier: null, invoice: { invoiceNumber: `TEST-${stamp}`, customer: { id: customerId } } })
    expect(res.json().deliveryNoteNumber).toBe(`TEST-DN-${stamp}-draft`)
  })

  it("needs DELIVERY_NOTES.SET_VERIFIER", async () => {
    expect((await post(viewer, "verifier", user.id)).statusCode).toBe(403)
  })

  it("needs a verifier before the issuer", async () => {
    expect((await post(user, "issuer", other.id)).json().error.code).toBe("ITEM_VERIFIER_REQUIRED")
  })

  it("needs the warehouse before the issuer, for a note verified before warehouses were asked", async () => {
    await db.deliveryNote.update({ where: { id: noteId }, data: { itemVerifierId: user.id } })
    expect((await post(user, "issuer", other.id)).json().error.code).toBe("DELIVERY_NOTE_WAREHOUSE_REQUIRED")
    await db.deliveryNote.update({ where: { id: noteId }, data: { itemVerifierId: null } })
  })

  it("refuses a warehouse that doesn't exist", async () => {
    expect((await post(user, "verifier", user.id, 2147483647)).statusCode).toBe(400)
  })

  it("only takes users from the dropdown", async () => {
    expect((await post(user, "verifier", viewer.id)).statusCode).toBe(400)
  })

  it("sets and changes the verifier while it's a draft", async () => {
    expect((await post(user, "verifier", other.id)).json().itemVerifierId).toBe(other.id)
    const res = await post(user, "verifier", user.id)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ status: "draft", itemVerifierId: user.id, warehouseId: mainId })
  })

  it("refuses the verifier as the issuer where the warehouse says so (Main)", async () => {
    const { error } = (await post(user, "issuer", user.id)).json()
    expect(error.code).toBe("SAME_VERIFIER_AND_ISSUER")
    expect(error.message).toContain("Main")
  })

  it("lets the verifier issue it from a warehouse that doesn't separate them", async () => {
    expect((await post(user, "verifier", user.id, smallId, smallNoteId)).statusCode).toBe(200)
    const res = await post(user, "issuer", user.id, smallId, smallNoteId)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ status: "issued", itemVerifierId: user.id, itemIssuerId: user.id, warehouseId: smallId })
  })

  it("issues it with a different issuer, then locks it", async () => {
    const res = await post(user, "issuer", other.id)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ status: "issued", itemVerifierId: user.id, itemIssuerId: other.id, warehouseId: mainId })
    expect(res.json().deliveryNoteNumber).toMatch(/^DN\d{2}[A-Z]{3}01\d{6}$/) // the draft's final number, in its branch (01)
    expect(res.json().issuedAt).not.toBeNull()
    expect((await post(user, "verifier", other.id)).json().error.code).toBe("DELIVERY_NOTE_NOT_DRAFT")
  })
})

describe("dispatch and delivered", () => {
  const today = new Date().toISOString().slice(0, 10)
  const dispatch = (who: TestUser, payload: object, id = noteId) =>
    app.inject({ method: "POST", url: `/api/v1/delivery-notes/${id}/dispatch`, headers: { cookie: who.cookie }, payload })
  const deliver = (who: TestUser, id = noteId) =>
    app.inject({ method: "POST", url: `/api/v1/delivery-notes/${id}/delivered`, headers: { cookie: who.cookie } })

  it("needs DELIVERY_NOTES.SET_DISPATCH and DELIVERY_NOTES.CONFIRM_DELIVERED", async () => {
    expect((await dispatch(viewer, { dispatchDate: today, deliveryMethod: "Courier" })).statusCode).toBe(403)
    expect((await deliver(viewer)).statusCode).toBe(403)
  })

  it("refuses a draft", async () => {
    expect((await deliver(user, draftOnlyId)).json().error.code).toBe("DELIVERY_NOTE_NOT_ISSUED")
    expect((await dispatch(user, { dispatchDate: today, deliveryMethod: null }, draftOnlyId)).json().error.code).toBe("DELIVERY_NOTE_NOT_ISSUED")
  })

  it("refuses a date more than a year away, or a method too long", async () => {
    expect((await dispatch(user, { dispatchDate: "2020-01-01", deliveryMethod: null })).statusCode).toBe(400)
    expect((await dispatch(user, { dispatchDate: today, deliveryMethod: "x".repeat(201) })).statusCode).toBe(400)
  })

  it("sets and changes the dispatch date and method of an issued note; an empty method is none", async () => {
    const first = await dispatch(user, { dispatchDate: today, deliveryMethod: "  Company lorry " })
    expect(first.statusCode).toBe(200)
    expect(first.json()).toMatchObject({ status: "issued", dispatchDate: today, deliveryMethod: "Company lorry" })
    expect((await dispatch(user, { dispatchDate: today, deliveryMethod: "" })).json().deliveryMethod).toBeNull()
  })

  it("confirms it delivered, with when and by whom, then refuses both again", async () => {
    const res = await deliver(user)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ status: "delivered", deliveredById: user.id, deliveredBy: { id: user.id } })
    expect(res.json().deliveredAt).not.toBeNull()
    expect((await deliver(user)).json().error.code).toBe("DELIVERY_NOTE_NOT_ISSUED")
    expect((await dispatch(user, { dispatchDate: today, deliveryMethod: "Courier" })).json().error.code).toBe("DELIVERY_NOTE_NOT_ISSUED")
  })

  it("refuses a cancelled note", async () => {
    await db.deliveryNote.update({ where: { id: smallNoteId }, data: { status: "cancelled" } })
    expect((await deliver(user, smallNoteId)).json().error.code).toBe("DELIVERY_NOTE_NOT_ISSUED")
    expect((await dispatch(user, { dispatchDate: today, deliveryMethod: null }, smallNoteId)).json().error.code).toBe("DELIVERY_NOTE_NOT_ISSUED")
  })
})

describe("cancel", () => {
  const cancel = (who: TestUser, id: number, payload: object = { reason: "Test: wrong note" }) =>
    app.inject({ method: "POST", url: `/api/v1/delivery-notes/${id}/cancel`, headers: { cookie: who.cookie }, payload })

  it("needs DELIVERY_NOTES.CANCEL and a reason", async () => {
    expect((await cancel(viewer, draftOnlyId)).statusCode).toBe(403)
    expect((await cancel(user, draftOnlyId, { reason: " " })).statusCode).toBe(400)
  })

  it("never cancels a note that moved goods", async () => {
    expect((await cancel(user, noteId)).json().error.code).toBe("DELIVERY_NOTE_MOVED_GOODS")
    expect((await db.deliveryNote.findUniqueOrThrow({ where: { id: noteId } })).status).toBe("delivered")
  })

  it("cancels a draft with its reason, then refuses it again", async () => {
    const res = await cancel(user, draftOnlyId)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ status: "cancelled", cancelReason: "Test: wrong note", cancelledBy: user.id, canceller: { id: user.id } })
    expect(res.json().cancelledAt).not.toBeNull()
    expect((await cancel(user, draftOnlyId)).json().error.code).toBe("DELIVERY_NOTE_CANCELLED")
  })
})
