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

// Uses ERP-DB like every integration test, and uses up this month's repair received note numbers. It changes the
// TECHNICIAN dropdown; afterAll puts it back.

let app: App
let user: TestUser // every repair received note permission, and a technician
let viewer: TestUser // can only view; not a technician
let branchId: number
let productId: string // serial-tracked
let customerId: string
let otherCustomerId: string
let invoiceId: number // finalized, to customerId: unitId was sold on it
let cancelledInvoiceId: number // to customerId, cancelled after it was finalized
let unitId: number
let stockUnitId: number // never sold
let restoreTechnicians: () => Promise<void>
const noteIds: number[] = []
const stamp = Date.now()
const serial = `TEST-RN-${stamp}`
const accessorySerial = `TEST-RN-${stamp}-ACC`

beforeAll(async () => {
  app = await startApp()
  user = await signIn(app, [
    "REPAIR_RECEIVED_NOTES.VIEW",
    "REPAIR_RECEIVED_NOTES.CREATE",
    "REPAIR_RECEIVED_NOTES.EDIT",
    "REPAIR_RECEIVED_NOTES.CONFIRM",
    "REPAIR_RECEIVED_NOTES.CANCEL",
    "REPAIR_RECEIVED_NOTES.REOPEN",
  ])
  viewer = await signIn(app, ["REPAIR_RECEIVED_NOTES.VIEW"])
  branchId = await mainBranchId()
  restoreTechnicians = await keepUserDropdown("TECHNICIAN")
  await pickDropdownUsers("TECHNICIAN", [user.id])

  const categoryId = (await db.category.create({ data: { name: `TEST-${stamp}` } })).id
  productId = (await db.product.create({ data: { sku: `TEST-${stamp}`, title: `Repair test ${stamp}`, categoryId, warrantyMonths: 12, trackingType: "serial", price: 100 } })).id
  customerId = (await db.customer.create({ data: { code: `TEST-${stamp}`, type: "B2B", name: `Test Customer ${stamp}`, country: "LKA" } })).id
  otherCustomerId = (await db.customer.create({ data: { code: `TEST-${stamp}-2`, type: "B2B", name: `Other Customer ${stamp}`, country: "LKA" } })).id
  const invoice = async (suffix: string, status: "finalized" | "cancelledAfterFinalized") =>
    (
      await db.invoice.create({
        data: {
          draftNumber: `TEST-RN-${stamp}${suffix}-draft`,
          invoiceNumber: `TEST-RN-${stamp}${suffix}`,
          status,
          finalizedAt: new Date(),
          cancelledAt: status === "cancelledAfterFinalized" ? new Date() : null,
          salesOrderId: (await db.salesOrder.create({ data: { orderNumber: `TEST-RN-SO-${stamp}${suffix}`, branchId } })).id,
          customerId,
          salesManagerId: user.id,
          dueDate: new Date(),
          branchId,
        },
      })
    ).id
  invoiceId = await invoice("", "finalized")
  cancelledInvoiceId = await invoice("-C", "cancelledAfterFinalized")
  unitId = (await db.serialItem.create({ data: { productId, serialNumber: serial, status: "sold", invoiceId } })).id
  stockUnitId = (await db.serialItem.create({ data: { productId, serialNumber: `${serial}-STOCK`, warehouseId: await mainWarehouseId() } })).id
  const accessoryId = (await db.accessory.create({ data: { name: `TEST-${stamp}` } })).id
  await db.serialItemAccessory.create({ data: { serialItemId: unitId, accessoryId, serialNumber: accessorySerial } })
})

afterAll(async () => {
  await db.repairJobEvent.deleteMany({ where: { repairReceivedNoteId: { in: noteIds } } })
  await db.repairReceivedNoteItem.deleteMany({ where: { repairReceivedNoteId: { in: noteIds } } })
  await db.repairReceivedNote.deleteMany({ where: { id: { in: noteIds } } })
  await db.serialItemAccessory.deleteMany({ where: { serialItemId: unitId } })
  await db.accessory.deleteMany({ where: { name: `TEST-${stamp}` } })
  await db.serialItem.deleteMany({ where: { id: { in: [unitId, stockUnitId] } } })
  const orders = await db.salesOrder.findMany({ where: { invoices: { some: { customerId } } }, select: { id: true } })
  await db.invoice.deleteMany({ where: { customerId } })
  await db.salesOrder.deleteMany({ where: { id: { in: orders.map((order) => order.id) } } })
  await db.product.deleteMany({ where: { id: productId } })
  await db.category.deleteMany({ where: { name: `TEST-${stamp}` } })
  await db.customer.deleteMany({ where: { id: { in: [customerId, otherCustomerId] } } })
  await restoreTechnicians()
  await cleanupTestUsers()
  await app.close()
})

const call = (method: "GET" | "POST" | "PATCH", url: string, payload?: object, who = user) =>
  app.inject({ method, url: `/api/v1/repair-received-notes${url}`, headers: { cookie: who.cookie }, ...(payload && { payload }) })

async function create(body: object, who = user) {
  const res = await call("POST", "", { receivedById: user.id, ...body }, who)
  if (res.statusCode === 201) noteIds.push(res.json().id)
  return res
}

describe("a repair received note's life", () => {
  let id: number

  it("looks up a known serial, by an accessory's serial too", async () => {
    const res = await call("GET", `/serial-lookup?serialNumber=${accessorySerial.toLowerCase()}`)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({
      id: unitId,
      serialNumber: serial,
      product: { id: productId },
      invoice: { id: invoiceId, invoiceNumber: `TEST-RN-${stamp}`, customer: { id: customerId } },
      warrantyEndsAt: null,
    })
    expect((await call("GET", "/serial-lookup?serialNumber=NOT-A-UNIT-123")).statusCode).toBe(404)
  })

  it("saves a GP item as received, linking the unit and taking its product", async () => {
    const res = await create({ customerId, oldInvoiceId: invoiceId, items: [{ serialNumber: serial.toLowerCase(), accessoriesReceived: "Charger" }] })
    expect(res.statusCode).toBe(201)
    expect(res.json()).toMatchObject({
      repairReceivedNoteNumber: expect.stringMatching(/^RN\d{2}[A-Z]{3}\d{2}\d{6}$/),
      status: "received",
      isNonGp: false,
      customer: { id: customerId },
      oldInvoiceId: invoiceId,
      oldInvoiceNumber: `TEST-RN-${stamp}`,
      receivedBy: { id: user.id },
      branchId,
      items: [{ lineNo: 1, productId, model: `Repair test ${stamp}`, category: `TEST-${stamp}`, serialNumber: serial, serialItemId: unitId, accessoriesReceived: "Charger" }],
    })
    id = res.json().id
  })

  it("refuses the same unit on a second open note", async () => {
    const res = await create({ customerId, oldInvoiceId: invoiceId, items: [{ serialNumber: serial }] })
    expect(res.json().error.code).toBe("ITEM_ALREADY_IN_REPAIR")
  })

  it("refuses an invoice or a unit the note's customer didn't buy", async () => {
    const refused = async (body: object, message: string) => {
      const res = await create(body)
      expect(res.statusCode).toBe(400)
      expect(res.json().error.message).toContain(message)
    }
    await refused({ customerId: otherCustomerId, oldInvoiceId: invoiceId, items: [{ model: "X" }] }, "another customer")
    await refused({ customerId, oldInvoiceId: cancelledInvoiceId, items: [{ model: "X" }] }, "isn't a finalized invoice")
    await refused({ customerId: otherCustomerId, items: [{ serialNumber: serial }] }, "sold to another customer")
    await refused({ customerId, oldInvoiceId: cancelledInvoiceId, items: [{ serialNumber: serial }] }, "isn't a finalized invoice")
    await refused({ customerId, items: [{ serialNumber: serial }] }, "find the purchase")
    await refused({ isNonGp: true, customerName: "Nimal", customerPhone: "0771234567", items: [{ serialNumber: serial }] }, "sold by Gunda Power")
    await refused({ customerId, items: [{ serialNumber: `${serial}-STOCK` }] }, "isn't sold to any customer")
  })

  it("refuses a non-technician, a wrong customer kind, a time in the future, and a viewer", async () => {
    expect((await create({ customerId, receivedById: viewer.id, items: [{ model: "X" }] })).statusCode).toBe(400)
    expect((await create({ isNonGp: true, customerId, items: [{ model: "X" }] })).statusCode).toBe(400)
    expect((await create({ customerId, receivedAt: "2099-01-01T00:00:00Z", items: [{ model: "X" }] })).statusCode).toBe(400)
    expect((await create({ customerId, items: [{ serialNumber: "NOT-A-UNIT-123" }] })).statusCode).toBe(400)
    expect((await create({ customerId, items: [{ model: "X" }] }, viewer)).statusCode).toBe(403)
  })

  it("records who brought it in when that isn't the customer, and finds the note by them", async () => {
    expect((await call("PATCH", `/${id}`, { requesterPhone: "0779999999" })).json().error.message).toContain("name of the person")
    const res = await call("PATCH", `/${id}`, { requesterName: `Kamal ${stamp}`, requesterPhone: "0779999999", requesterNote: "Homeowner; NIC shown" })
    expect(res.json()).toMatchObject({ customerId, requesterName: `Kamal ${stamp}`, requesterPhone: "0779999999", requesterAddress: null, requesterNote: "Homeowner; NIC shown" })
    const found = await call("GET", `/?q=Kamal ${stamp}`)
    expect(found.json().data.map((row: { id: number }) => row.id)).toEqual([id])
  })

  it("edits a received note, but never so its item no longer fits its customer", async () => {
    expect((await call("PATCH", `/${id}`, { isNonGp: true, customerId: null })).statusCode).toBe(400)
    // The unit was sold by Gunda Power, so the note can't become non-GP, nor change customer, nor drop its invoice.
    const typed = { isNonGp: true, customerId: null, oldInvoiceId: null, customerName: "Nimal", customerPhone: "0771234567" }
    // A non-GP note's typed customer is who brought it: the requester must go too.
    expect((await call("PATCH", `/${id}`, typed)).json().error.message).toContain("type them as the customer")
    Object.assign(typed, { requesterName: null, requesterPhone: null, requesterNote: null })
    expect((await call("PATCH", `/${id}`, typed)).json().error.message).toContain("sold by Gunda Power")
    expect((await call("PATCH", `/${id}`, { customerId: otherCustomerId })).json().error.message).toContain("another customer")
    expect((await call("PATCH", `/${id}`, { oldInvoiceId: null })).json().error.message).toContain("find the purchase")
    const res = await call("PATCH", `/${id}`, { initialObservations: "No display" })
    expect(res.json()).toMatchObject({ isNonGp: false, customerId, oldInvoiceId: invoiceId, initialObservations: "No display", items: [{ serialItemId: unitId }] })
  })

  it("confirms the repair once, and then can't be edited", async () => {
    const res = await call("POST", `/${id}/confirm`)
    expect(res.json()).toMatchObject({ status: "repairConfirmed", confirmer: { id: user.id } })
    expect((await call("POST", `/${id}/confirm`)).json().error.code).toBe("REPAIR_RECEIVED_NOTE_STATUS")
    expect((await call("PATCH", `/${id}`, { initialObservations: "Later" })).json().error.code).toBe("REPAIR_RECEIVED_NOTE_STATUS")
  })

  it("is found in its list window and by a search", async () => {
    const window = await call("GET", "/?since=2099-01-01&limit=100")
    expect(window.json().data.map((row: { id: number }) => row.id)).toContain(id)
    const found = await call("GET", `/?q=${serial}`)
    expect(found.json().data).toMatchObject([{ id, items: [{ serialNumber: serial }] }])
  })

  it("cancels with a reason, which frees the unit for another note", async () => {
    const res = await call("POST", `/${id}/cancel`, { reason: "Customer took it back" })
    expect(res.json()).toMatchObject({
      status: "cancelled",
      cancelReason: "Customer took it back",
      canceller: { id: user.id },
      events: [
        { action: "received", toStatus: "received" },
        { action: "confirmed", fromStatus: "received", toStatus: "repairConfirmed" },
        { action: "cancelled", fromStatus: "repairConfirmed", toStatus: "cancelled", reason: "Customer took it back" },
      ],
    })
    expect((await call("POST", `/${id}/cancel`, { reason: "Again" })).json().error.code).toBe("REPAIR_RECEIVED_NOTE_STATUS")
    expect((await create({ customerId, oldInvoiceId: invoiceId, items: [{ serialNumber: serial }] })).statusCode).toBe(201)
  })

  it("reopens only while its item isn't in for repair on another note", async () => {
    expect((await call("POST", `/${id}/reopen`, { reason: "By mistake" })).json().error.code).toBe("ITEM_ALREADY_IN_REPAIR")
    const other = noteIds.at(-1)!
    await call("POST", `/${other}/cancel`, { reason: "Taken in twice" })
    const res = await call("POST", `/${id}/reopen`, { reason: "Cancelled by mistake" })
    expect(res.json()).toMatchObject({ status: "repairConfirmed", cancelReason: null, cancelledAt: null })
    expect(res.json().events.at(-1)).toMatchObject({ action: "reopened", fromStatus: "cancelled", toStatus: "repairConfirmed", reason: "Cancelled by mistake" })
    expect((await call("POST", `/${id}/reopen`, { reason: "Again" })).json().error.code).toBe("REPAIR_RECEIVED_NOTE_STATUS")
  })
})

describe("a create sent twice with one Idempotency-Key", () => {
  it("makes one note, one after the other or at the same instant", async () => {
    const send = async (key: string) => {
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/repair-received-notes",
        headers: { cookie: user.cookie, "idempotency-key": key },
        payload: { receivedById: user.id, customerId, items: [{ model: "X" }] },
      })
      if (res.statusCode === 201) noteIds.push(res.json().id)
      return res
    }
    const key = crypto.randomUUID()
    const first = await send(key)
    const again = await send(key)
    expect([first.statusCode, again.statusCode]).toEqual([201, 201])
    expect(again.json()).toEqual(first.json())

    const together = crypto.randomUUID()
    const [a, b] = await Promise.all([send(together), send(together)])
    expect([a.statusCode, b.statusCode]).toEqual([201, 201])
    expect(a.json().id).toBe(b.json().id)
    expect(await db.repairReceivedNote.count({ where: { requestKey: { in: [key, together] } } })).toBe(2)
  })
})
