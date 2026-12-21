import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import type { App } from "#app.js"
import { db } from "#core/db.js"
import { EmailNotSentError } from "../troubleshoots.errors.js"
import { cleanupTestUsers, mainBranchId, mainWarehouseId, signIn, startApp, type TestUser } from "#test/helpers.js"

// Uses ERP-DB like every integration test, and uses up this month's troubleshoot numbers. No email leaves: the SMTP
// send is replaced, so a send can be made to succeed or fail.

const sent = vi.hoisted(() => vi.fn())
vi.mock("../troubleshoots.email.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../troubleshoots.email.js")>()),
  sendReplacementEmail: sent,
}))

let app: App
let user: TestUser // every troubleshoot permission but RESEND_EMAIL
let viewer: TestUser // can only view
let resender: TestUser // may send the email again
let branchId: number
let productId: string // serial-tracked
let customerId: string
let otherCustomerId: string
let invoiceId: number // finalized, to customerId by user: unitId was sold on it
let unitId: number
let stockUnitId: number // never sold
const troubleshootIds: number[] = []
const stamp = Date.now()
const serial = `TEST-TS-${stamp}`
const report = { installationDate: "2025-01-10", installerName: `Solar ${stamp}`, country: "Sri Lanka", city: "Colombo" }

beforeAll(async () => {
  app = await startApp()
  user = await signIn(app, [
    "TROUBLESHOOTS.VIEW",
    "TROUBLESHOOTS.CREATE",
    "TROUBLESHOOTS.EDIT",
    "TROUBLESHOOTS.CONFIRM_REPLACEMENT",
    "TROUBLESHOOTS.SEND_EMAIL",
    "TROUBLESHOOTS.SET_FEE",
    "TROUBLESHOOTS.CANCEL",
    "TROUBLESHOOTS.DELETE",
  ])
  viewer = await signIn(app, ["TROUBLESHOOTS.VIEW"])
  resender = await signIn(app, ["TROUBLESHOOTS.VIEW", "TROUBLESHOOTS.SEND_EMAIL", "TROUBLESHOOTS.RESEND_EMAIL"])
  branchId = await mainBranchId()

  const categoryId = (await db.category.create({ data: { name: `TEST-${stamp}` } })).id
  productId = (await db.product.create({ data: { sku: `TEST-${stamp}`, title: `Inverter ${stamp}`, categoryId, warrantyMonths: 12, trackingType: "serial", price: 100 } })).id
  customerId = (await db.customer.create({ data: { code: `TEST-${stamp}`, type: "B2B", name: `Test Customer ${stamp}`, email: "customer@example.com", country: "LKA" } })).id
  otherCustomerId = (await db.customer.create({ data: { code: `TEST-${stamp}-2`, type: "B2B", name: `Other Customer ${stamp}`, country: "LKA" } })).id
  invoiceId = (
    await db.invoice.create({
      data: {
        draftNumber: `TEST-TS-${stamp}-draft`,
        invoiceNumber: `TEST-TS-${stamp}`,
        status: "finalized",
        finalizedAt: new Date(),
        salesOrderId: (await db.salesOrder.create({ data: { orderNumber: `TEST-TS-SO-${stamp}`, branchId } })).id,
        customerId,
        salesManagerId: user.id,
        dueDate: new Date(),
        branchId,
      },
    })
  ).id
  unitId = (await db.serialItem.create({ data: { productId, serialNumber: serial, status: "sold", invoiceId } })).id
  stockUnitId = (await db.serialItem.create({ data: { productId, serialNumber: `${serial}-STOCK`, warehouseId: await mainWarehouseId() } })).id
})

afterAll(async () => {
  await db.troubleshootEvent.deleteMany({ where: { troubleshootId: { in: troubleshootIds } } })
  await db.troubleshoot.deleteMany({ where: { id: { in: troubleshootIds } } })
  await db.serialItem.deleteMany({ where: { id: { in: [unitId, stockUnitId] } } })
  const orders = await db.salesOrder.findMany({ where: { invoices: { some: { customerId } } }, select: { id: true } })
  await db.invoice.deleteMany({ where: { customerId } })
  await db.salesOrder.deleteMany({ where: { id: { in: orders.map((order) => order.id) } } })
  await db.product.deleteMany({ where: { id: productId } })
  await db.category.deleteMany({ where: { name: `TEST-${stamp}` } })
  await db.customer.deleteMany({ where: { id: { in: [customerId, otherCustomerId] } } })
  await cleanupTestUsers()
  await app.close()
})

const call = (method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, payload?: object, who = user) =>
  app.inject({ method, url: `/api/v1/troubleshoots${url}`, headers: { cookie: who.cookie }, ...(payload && { payload }) })

async function create(body: object, who = user) {
  const res = await call("POST", "", { ...report, ...body }, who)
  if (res.statusCode === 201) troubleshootIds.push(res.json().id)
  return res
}

const email = { to: "customer@example.com", cc: ["accounts@example.com"], subject: "Approval", body: "Dear Sir / Madam,\n\nApproved." }

describe("a troubleshoot's life", () => {
  let id: number

  it("saves a GP claim in progress, linking the unit and taking its product", async () => {
    const res = await create({ customerId, oldInvoiceId: invoiceId, serialNumber: serial.toLowerCase(), errorCode: "F01", batteryCellVoltages: [{ cell: "1", voltage: "3.2" }] })
    expect(res.statusCode).toBe(201)
    expect(res.json()).toMatchObject({
      troubleshootNumber: expect.stringMatching(/^TS\d{2}[A-Z]{3}\d{2}\d{6}$/),
      status: "inProgress",
      customer: { id: customerId },
      oldInvoiceNumber: `TEST-TS-${stamp}`,
      serialItemId: unitId,
      serialNumber: serial,
      productId,
      model: `Inverter ${stamp}`,
      installationDate: "2025-01-10",
      batteryCellVoltages: [{ cell: "1", voltage: "3.2" }],
      branchId,
      events: [{ action: "created", fromStatus: null, toStatus: "inProgress" }],
    })
    id = res.json().id
  })

  it("refuses the same unit on a second open claim", async () => {
    expect((await create({ customerId, oldInvoiceId: invoiceId, serialNumber: serial })).json().error.code).toBe("UNIT_ALREADY_CLAIMED")
  })

  it("refuses a unit the customer didn't buy on the invoice, and a viewer", async () => {
    const refused = async (body: object, message: string) => {
      const res = await create(body)
      expect(res.statusCode).toBe(400)
      expect(res.json().error.message).toContain(message)
    }
    await refused({ customerId: otherCustomerId, oldInvoiceId: invoiceId, serialNumber: "X1", model: "X" }, "another customer")
    await refused({ customerId, serialNumber: serial }, "find the purchase")
    await refused({ isNonGp: true, customerName: "Nimal", customerPhone: "0771234567", serialNumber: serial }, "sold by Gunda Power")
    await refused({ customerId, serialNumber: `${serial}-STOCK` }, "isn't sold to any customer")
    await refused({ customerId, serialNumber: "NOT-A-UNIT-123" }, "Pick the product or type the model")
    expect((await create({ customerId, serialNumber: "X1", model: "X", reportedAt: "2099-01-01T00:00:00Z" })).statusCode).toBe(400)
    expect((await create({ customerId, serialNumber: "X1", model: "X" }, viewer)).statusCode).toBe(403)
  })

  it("saves a non-GP claim with a typed customer and model, and deletes it while in progress", async () => {
    const res = await create({ isNonGp: true, customerName: "Nimal", customerPhone: "0771234567", customerEmail: "Nimal@Example.com", model: "Other 5K" })
    expect(res.json()).toMatchObject({ isNonGp: true, customerEmail: "nimal@example.com", serialItemId: null, productId: null, model: "Other 5K" })
    const other = res.json().id
    expect((await call("DELETE", `/${other}`)).statusCode).toBe(204)
    expect((await call("GET", `/${other}`)).statusCode).toBe(404)
  })

  it("edits the report, but never so the unit no longer fits its customer", async () => {
    expect((await call("PATCH", `/${id}`, { customerId: otherCustomerId })).json().error.message).toContain("another customer")
    expect((await call("PATCH", `/${id}`, { oldInvoiceId: null })).json().error.message).toContain("find the purchase")
    const res = await call("PATCH", `/${id}`, { errorMessage: "Grid lost", ledAlarm: true, installerComments: ["Checked twice"] })
    expect(res.json()).toMatchObject({ errorMessage: "Grid lost", ledAlarm: true, installerComments: ["Checked twice"], serialItemId: unitId })
  })

  it("offers the email only once the replacement is confirmed", async () => {
    expect((await call("GET", `/${id}/email`)).json().error.code).toBe("TROUBLESHOOT_STATUS")
    const res = await call("POST", `/${id}/confirm-replacement`, { manufacturerReference: "RMA-77" })
    expect(res.json()).toMatchObject({ status: "replacementConfirmed", manufacturerReference: "RMA-77", confirmer: { id: user.id } })
    expect((await call("POST", `/${id}/confirm-replacement`, {})).json().error.code).toBe("TROUBLESHOOT_STATUS")

    const draft = (await call("GET", `/${id}/email`)).json()
    expect(draft).toMatchObject({ to: "customer@example.com", subject: `Approval Received from Manufacturer to Replace Inverter, Serial# NO.: ${serial}`, attachmentName: "Customer acceptance letter.docx" })
    expect(draft.cc).toContain(user.email)
    expect(draft.body).toMatch(/^Dear Sir \/ Madam,/)
  })

  it("saves nothing when the email isn't sent", async () => {
    sent.mockRejectedValueOnce(new EmailNotSentError("connection refused"))
    const res = await call("POST", `/${id}/send-email`, email)
    expect(res.statusCode).toBe(502)
    expect((await call("GET", `/${id}`)).json()).toMatchObject({ status: "replacementConfirmed", emailSentAt: null })
  })

  it("sends the email once; sending it again needs RESEND_EMAIL (D28)", async () => {
    sent.mockResolvedValue(undefined)
    const res = await call("POST", `/${id}/send-email`, email)
    expect(res.json()).toMatchObject({ status: "emailSent", emailTo: "customer@example.com", emailCc: ["accounts@example.com"], emailSender: { id: user.id } })
    expect(sent).toHaveBeenLastCalledWith({ isNonGp: false, ...email })
    const sends = sent.mock.calls.length
    const again = await call("POST", `/${id}/send-email`, { ...email, to: "other@example.com" })
    expect(again.statusCode).toBe(403)
    expect(again.json().error.details).toEqual({ permission: "TROUBLESHOOTS.RESEND_EMAIL" })
    expect(sent).toHaveBeenCalledTimes(sends)
    const resent = await call("POST", `/${id}/send-email`, { ...email, to: "other@example.com" }, resender)
    expect(resent.json()).toMatchObject({ status: "emailSent", emailTo: "other@example.com" })
    expect((await call("GET", `/${id}/email`)).json()).toMatchObject({ subject: "Approval" })
    expect((await call("PATCH", `/${id}`, { city: "Kandy" })).json().error.code).toBe("TROUBLESHOOT_STATUS")
  })

  it("sets and removes a fee, writing each change to the history", async () => {
    expect((await call("PUT", `/${id}/fee`, { fee: 0 })).statusCode).toBe(400)
    expect((await call("PUT", `/${id}/fee`, { fee: 2500.5 })).json()).toMatchObject({ fee: 2500.5, status: "emailSent" })
    expect((await call("PUT", `/${id}/fee`, { fee: null })).json().fee).toBeNull()
  })

  it("is found in its list window and by a search", async () => {
    expect((await call("GET", "/?since=2099-01-01&limit=100")).json().data.map((row: { id: number }) => row.id)).toContain(id)
    expect((await call("GET", "/?q=RMA-77")).json().data).toMatchObject([{ id }])
  })

  it("cancels with a reason, which frees the unit for another claim", async () => {
    expect((await call("DELETE", `/${id}`)).json().error.code).toBe("TROUBLESHOOT_STATUS")
    const res = await call("POST", `/${id}/cancel`, { reason: "Manufacturer withdrew" })
    expect(res.json()).toMatchObject({ status: "cancelled", cancelReason: "Manufacturer withdrew", canceller: { id: user.id } })
    expect(res.json().events.map((event: { action: string; detail: string | null }) => [event.action, event.detail])).toEqual([
      ["created", null],
      ["replacementConfirmed", null],
      ["emailSent", "customer@example.com"],
      ["emailSent", "other@example.com"],
      ["feeSet", "2500.50"],
      ["feeSet", "No fee"],
      ["cancelled", "Manufacturer withdrew"],
    ])
    expect((await call("POST", `/${id}/cancel`, { reason: "Again" })).json().error.code).toBe("TROUBLESHOOT_STATUS")
    expect((await create({ customerId, oldInvoiceId: invoiceId, serialNumber: serial })).statusCode).toBe(201)
  })
})
