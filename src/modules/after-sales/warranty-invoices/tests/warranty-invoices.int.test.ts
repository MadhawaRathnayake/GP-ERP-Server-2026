import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import type { App } from "#app.js"
import { db } from "#core/db.js"
import {
  cleanupTestUsers,
  keepUserDropdown,
  mainBranchId,
  mainWarehouseId,
  pickDropdownUsers,
  putStockInMain,
  signIn,
  startApp,
  type TestUser,
} from "#test/helpers.js"

// Uses ERP-DB like every integration test, and uses up this month's troubleshoot, invoice and delivery note numbers. It
// changes the ITEM_VERIFIER and ITEM_ISSUER dropdowns; afterAll puts them back. One GP claim for a faulty inverter
// (docs/plans/after-sales.md D5, D24, D26): a free warranty invoice with the rest of the warranty, its scan, finalize,
// its delivery note issued (the claim issued, the faulty unit replaced), Reverse issue; then a fee invoice, confirmed.
// The claim is never emailed until after the issue (D28). No email leaves: the SMTP call is mocked.

vi.mock("#modules/after-sales/troubleshoots/troubleshoots.email.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("#modules/after-sales/troubleshoots/troubleshoots.email.js")>()),
  sendReplacementEmail: vi.fn().mockResolvedValue(undefined),
}))

let app: App
let user: TestUser // every warranty invoice and troubleshoot permission, and the delivery note's verifier
let clerk: TestUser // makes and cancels warranty invoices, without the guards CHANGE_FEE and REVERSE_ISSUE (D27)
let issuer: TestUser // the delivery note's issuer (Main needs two people)
let viewer: TestUser // can only view warranty invoices
let branchId: number
let mainId: number
let customerId: string
let productId: string // serial-tracked, 120 months' warranty
let saleId: number // finalized, to customerId: the faulty unit was sold on it, its warranty ends in 2032
let faultyId: number
let replacementId: number // in stock in Main
let claimId: number
let invoiceId: number
let restoreVerifiers: () => Promise<void>
let restoreIssuers: () => Promise<void>
const stamp = Date.now()
const faultyEnds = "2032-03-12"

beforeAll(async () => {
  app = await startApp()
  user = await signIn(app, [
    "TROUBLESHOOTS.VIEW",
    "TROUBLESHOOTS.CREATE",
    "TROUBLESHOOTS.EDIT",
    "TROUBLESHOOTS.SEND_EMAIL",
    "TROUBLESHOOTS.SET_FEE",
    "TROUBLESHOOTS.CANCEL",
    "WARRANTY_INVOICES.VIEW",
    "WARRANTY_INVOICES.CREATE",
    "WARRANTY_INVOICES.EDIT",
    "WARRANTY_INVOICES.ADD_SERIALS",
    "WARRANTY_INVOICES.CONFIRM_PAYMENT",
    "WARRANTY_INVOICES.CONFIRM_CREDIT",
    "WARRANTY_INVOICES.UNDO_CONFIRMATION",
    "WARRANTY_INVOICES.FINALIZE",
    "WARRANTY_INVOICES.CANCEL",
    "WARRANTY_INVOICES.CHANGE_FEE",
    "WARRANTY_INVOICES.REVERSE_ISSUE",
    "INVOICES.VIEW",
    "INVOICES.FINALIZE",
    "INVOICES.ADD_SERIALS",
    "DELIVERY_NOTES.VIEW",
    "DELIVERY_NOTES.SET_VERIFIER",
  ])
  clerk = await signIn(app, ["WARRANTY_INVOICES.VIEW", "WARRANTY_INVOICES.CREATE", "WARRANTY_INVOICES.EDIT", "WARRANTY_INVOICES.CANCEL"])
  issuer = await signIn(app, ["DELIVERY_NOTES.SET_ISSUER"])
  viewer = await signIn(app, ["WARRANTY_INVOICES.VIEW"])
  restoreVerifiers = await keepUserDropdown("ITEM_VERIFIER")
  restoreIssuers = await keepUserDropdown("ITEM_ISSUER")
  await pickDropdownUsers("ITEM_VERIFIER", [user.id])
  await pickDropdownUsers("ITEM_ISSUER", [issuer.id])
  branchId = await mainBranchId()
  mainId = await mainWarehouseId()

  const categoryId = (await db.category.create({ data: { name: `TEST-${stamp}` } })).id
  productId = (
    await db.product.create({ data: { sku: `TEST-${stamp}`, title: `Inverter ${stamp}`, categoryId, warrantyMonths: 120, trackingType: "serial", price: 100 } })
  ).id
  customerId = (await db.customer.create({ data: { code: `TEST-${stamp}`, type: "B2B", name: `Test Customer ${stamp}`, email: "customer@example.com", country: "LKA" } })).id
  saleId = (
    await db.invoice.create({
      data: {
        draftNumber: `TEST-WI-${stamp}-draft`,
        invoiceNumber: `TEST-WI-${stamp}`,
        status: "finalized",
        finalizedAt: new Date("2022-03-12T04:00:00Z"),
        salesOrderId: (await db.salesOrder.create({ data: { orderNumber: `TEST-WI-SO-${stamp}`, branchId } })).id,
        customerId,
        salesManagerId: user.id,
        dueDate: new Date(),
        branchId,
        items: {
          create: {
            lineNo: 1,
            productId,
            description: `Inverter ${stamp}`,
            trackingType: "serial",
            quantity: 1,
            unitPrice: 100,
            unitCost: 0,
            subtotal: 100,
            discountAmount: 0,
            taxAmount: 0,
            lineTotal: 100,
            warrantyMonths: 120,
            warrantyEndsAt: new Date(`${faultyEnds}T00:00:00Z`),
          },
        },
      },
    })
  ).id
  faultyId = (await db.serialItem.create({ data: { productId, serialNumber: `TEST-WI-${stamp}-F`, status: "sold", invoiceId: saleId } })).id
  replacementId = (await db.serialItem.create({ data: { productId, serialNumber: `TEST-WI-${stamp}-R`, warehouseId: mainId } })).id
  await putStockInMain(productId, 1)

  const claim = await call("POST", "/troubleshoots", {
    isNonGp: false,
    customerId,
    oldInvoiceId: saleId,
    serialNumber: `TEST-WI-${stamp}-F`,
    installationDate: "2022-04-01",
    installerName: `Solar ${stamp}`,
    country: "Sri Lanka",
    city: "Colombo",
  })
  claimId = claim.json().id
})

afterAll(async () => {
  // First, so a failing delete below can't leave the real verifiers and issuers lost.
  await restoreVerifiers()
  await restoreIssuers()
  const invoices = await db.invoice.findMany({ where: { warrantyClaimId: claimId }, select: { id: true } })
  const ids = invoices.map((invoice) => invoice.id)
  await db.deliveryNote.deleteMany({ where: { invoiceId: { in: ids } } })
  await db.invoiceSerialItem.deleteMany({ where: { invoiceId: { in: ids } } })
  await db.serialItemMovement.deleteMany({ where: { serialItemId: { in: [faultyId, replacementId] } } })
  await db.stockMovement.deleteMany({ where: { productId } })
  await db.invoiceItem.deleteMany({ where: { invoiceId: { in: [...ids, saleId] } } })
  // The claim's invoices and the claim point at the faulty unit, and the faulty unit at the sale.
  await db.invoice.deleteMany({ where: { id: { in: ids } } })
  await db.troubleshootEvent.deleteMany({ where: { troubleshootId: claimId } })
  await db.troubleshoot.deleteMany({ where: { id: claimId } })
  await db.serialItem.deleteMany({ where: { id: { in: [faultyId, replacementId] } } })
  const orders = await db.salesOrder.findMany({ where: { invoices: { some: { id: saleId } } }, select: { id: true } })
  await db.invoice.deleteMany({ where: { id: saleId } })
  await db.salesOrder.deleteMany({ where: { id: { in: orders.map((order) => order.id) } } })
  await db.stockLevel.deleteMany({ where: { productId } })
  await db.product.deleteMany({ where: { id: productId } })
  await db.category.deleteMany({ where: { name: `TEST-${stamp}` } })
  await db.customer.deleteMany({ where: { id: customerId } })
  await cleanupTestUsers()
  await app.close()
})

/** A guard's refusal: 403 naming the key. */
const refusedFor = (res: { statusCode: number; json: () => { error: { details: unknown } } }, permission: string) => {
  expect(res.statusCode).toBe(403)
  expect(res.json().error.details).toEqual({ permission })
}

function call(method: "GET" | "POST" | "PATCH" | "PUT", url: string, payload?: object, who = user) {
  return app.inject({ method, url: `/api/v1${url}`, headers: { cookie: who.cookie }, ...(payload && { payload }) })
}

/** The product's figures: available, committed, and on hand in Main. */
async function stock() {
  const product = await db.product.findUniqueOrThrow({ where: { id: productId }, select: { stockAvailable: true, stockCommitted: true } })
  const level = await db.stockLevel.findUnique({ where: { productId_warehouseId: { productId, warehouseId: mainId } } })
  return { available: product.stockAvailable, committed: product.stockCommitted, onHand: level?.onHand ?? 0 }
}

const claimStatus = async () => (await db.troubleshoot.findUniqueOrThrow({ where: { id: claimId }, select: { status: true } })).status
const unitStatus = async (id: number) => (await db.serialItem.findUniqueOrThrow({ where: { id }, select: { status: true } })).status
/** A line for the replacement with the rest of the faulty unit's warranty. */
const rest = () => ({ productId, quantity: 1, warranty: { choice: "rest" } })

describe("a warranty claim's invoice", () => {
  it("is made once the replacement is confirmed, emailed or not (D28)", async () => {
    expect((await call("POST", "/warranty-invoices", { troubleshootId: claimId, lines: [rest()] })).json().error.code).toBe("TROUBLESHOOT_STATUS")
    // Confirm Replacement, as its route leaves it (tested in troubleshoots.int.test.ts); no email is sent.
    await db.troubleshoot.update({ where: { id: claimId }, data: { status: "replacementConfirmed", confirmedAt: new Date() } })
  })

  it("asks for a reason for no warranty, and refuses another customer for a GP claim", async () => {
    const none = await call("POST", "/warranty-invoices", { troubleshootId: claimId, lines: [{ productId, quantity: 1, warranty: { choice: "none" } }] })
    expect(none.statusCode).toBe(400)
    const other = await call("POST", "/warranty-invoices", { troubleshootId: claimId, customerId: "CUST999999", lines: [rest()] })
    expect(other.statusCode).toBe(400)
    expect((await call("POST", "/warranty-invoices", { troubleshootId: claimId, lines: [rest()] }, viewer)).statusCode).toBe(403)
  })

  it("is 0.00 for a free claim, with the rest of the faulty unit's warranty, and moves no stock yet", async () => {
    const before = await stock()
    const res = await call("POST", "/warranty-invoices", { troubleshootId: claimId, lines: [rest()], faultyUnitReceived: true })
    expect(res.statusCode).toBe(201)
    const invoice = res.json()
    invoiceId = invoice.id
    expect(invoice).toMatchObject({
      status: "draft",
      warrantyClaimId: claimId,
      customerId,
      serviceCharge: null,
      grandTotal: 0,
      oldInvoiceId: saleId,
      warrantyClaim: { faultyUnitReceived: true, letterReceived: false, faultyWarrantyEndsAt: faultyEnds },
    })
    expect(invoice.items).toMatchObject([{ productId, quantity: 1, unitPrice: 0, lineTotal: 0, warrantyChoice: "rest", warrantyMonths: 0 }])
    // The claim gives the form the same warranty end the invoice is measured against.
    expect((await call("GET", `/troubleshoots/${claimId}`)).json()).toMatchObject({ faultyWarrantyEndsAt: faultyEnds })
    expect(await stock()).toEqual(before)
    const row = await db.invoice.findUniqueOrThrow({ where: { id: invoiceId }, select: { type: true, salesOrderId: true } })
    expect(row).toEqual({ type: "warranty", salesOrderId: null })
  })

  it("is one per claim, and holds the claim's fee, edit and cancel", async () => {
    expect((await call("POST", "/warranty-invoices", { troubleshootId: claimId, lines: [rest()] })).json().error.code).toBe("WARRANTY_INVOICE_EXISTS")
    expect((await call("PATCH", `/troubleshoots/${claimId}`, { city: "Kandy" })).json().error.code).toBe("CLAIM_INVOICED")
    expect((await call("PUT", `/troubleshoots/${claimId}/fee`, { fee: 500 })).json().error.code).toBe("CLAIM_INVOICED")
    expect((await call("POST", `/troubleshoots/${claimId}/cancel`, { reason: "x" })).json().error.code).toBe("CLAIM_INVOICED")
  })

  it("isn't a sales invoice: the invoice routes leave it out or refuse it", async () => {
    expect((await call("GET", `/invoices/${invoiceId}`)).json().error.code).toBe("WARRANTY_INVOICE")
    expect((await call("GET", `/invoices/by-ids?ids=${invoiceId}`)).json()).toEqual([])
    expect((await call("POST", `/invoices/${invoiceId}/finalize`)).json().error.code).toBe("WARRANTY_INVOICE")
    const scan = await call("POST", `/invoices/${invoiceId}/serials/scan`, { code: `TEST-WI-${stamp}-R`, warehouseId: mainId })
    expect(scan.json().error.code).toBe("WARRANTY_INVOICE")
  })

  it("needs its replacement unit scanned, and has nothing to confirm at 0.00", async () => {
    expect((await call("POST", `/warranty-invoices/${invoiceId}/finalize`)).json().error.code).toBe("SERIALS_MISSING")
    expect((await call("POST", `/warranty-invoices/${invoiceId}/confirm-payment`)).json().error.code).toBe("CONFIRMATION_MISMATCH")
    const scan = await call("POST", `/warranty-invoices/${invoiceId}/serials/scan`, { code: `TEST-WI-${stamp}-R`, warehouseId: mainId })
    expect(scan.json().added).toMatchObject([{ serialItemId: replacementId }])
  })

  it("finalizes from its draft: the unit sold and committed, the rest of the warranty, a delivery note, the claim invoiced", async () => {
    const res = await call("POST", `/warranty-invoices/${invoiceId}/finalize`)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ status: "finalized", deliveryNote: { status: "draft" } })
    expect(res.json().items[0].warrantyEndsAt).toBe(faultyEnds)
    expect(await stock()).toEqual({ available: 0, committed: 1, onHand: 1 })
    expect(await unitStatus(replacementId)).toBe("sold")
    expect(await claimStatus()).toBe("invoiced")
  })

  it("issues the claim when its delivery note is issued: the unit leaves, the faulty unit is replaced", async () => {
    const noteId = (await call("GET", `/warranty-invoices/${invoiceId}`)).json().deliveryNote.id
    // So the note links to the warranty invoice's page, not /invoices/:id (which refuses it).
    expect((await call("GET", `/delivery-notes/${noteId}`)).json().invoice.warrantyClaimId).toBe(claimId)
    expect((await call("POST", `/delivery-notes/${noteId}/verifier`, { userId: user.id, warehouseId: mainId })).statusCode).toBe(200)
    expect((await call("POST", `/delivery-notes/${noteId}/issuer`, { userId: issuer.id }, issuer)).statusCode).toBe(200)
    expect(await claimStatus()).toBe("issued")
    expect(await unitStatus(faultyId)).toBe("replaced")
    expect(await stock()).toEqual({ available: 0, committed: 0, onHand: 0 })
  })

  it("can still email the customer once issued, which leaves the claim issued (D28)", async () => {
    const email = { to: "customer@example.com", cc: [], subject: "Replacement", body: "Body" }
    expect((await call("POST", `/troubleshoots/${claimId}/send-email`, email)).json()).toMatchObject({ status: "issued", emailTo: "customer@example.com" })
  })

  it("Reverse issue: needs REVERSE_ISSUE and a reason; the unit back in Main, the claim emailed (waiting for its invoice)", async () => {
    refusedFor(await call("POST", `/warranty-invoices/${invoiceId}/cancel`, { reason: "Wrong unit handed over" }, clerk), "WARRANTY_INVOICES.REVERSE_ISSUE")
    expect(await claimStatus()).toBe("issued")
    expect((await call("POST", `/warranty-invoices/${invoiceId}/cancel`, {})).statusCode).toBe(400)
    const res = await call("POST", `/warranty-invoices/${invoiceId}/cancel`, { reason: "Wrong unit handed over" })
    expect(res.json()).toMatchObject({ status: "cancelledAfterFinalized", deliveryNote: { status: "cancelled" } })
    expect(await stock()).toEqual({ available: 1, committed: 0, onHand: 1 })
    expect(await unitStatus(replacementId)).toBe("inStock")
    expect(await unitStatus(faultyId)).toBe("sold")
    expect(await claimStatus()).toBe("emailSent")
  })

  it("with a fee: VAT added by default or left off, confirmed with a payment method before it is finalized", async () => {
    const full = { productId, quantity: 1, warranty: { choice: "full" } }
    // The claim has no fee: giving the invoice one is changing it (CHANGE_FEE, D27).
    refusedFor(await call("POST", "/warranty-invoices", { troubleshootId: claimId, fee: 1000, lines: [full] }, clerk), "WARRANTY_INVOICES.CHANGE_FEE")
    const res = await call("POST", "/warranty-invoices", { troubleshootId: claimId, fee: 1000, lines: [full] })
    expect(res.json()).toMatchObject({ serviceCharge: 1000, serviceTaxRate: 18, taxTotal: 180, grandTotal: 1180 })
    expect(res.json().items[0]).toMatchObject({ warrantyChoice: "full", warrantyMonths: 120 })
    const id = res.json().id
    refusedFor(await call("PATCH", `/warranty-invoices/${id}`, { addVat: false }, clerk), "WARRANTY_INVOICES.CHANGE_FEE")
    expect((await call("PATCH", `/warranty-invoices/${id}`, { addVat: false })).json()).toMatchObject({ serviceTaxRate: 0, grandTotal: 1000 })
    // Sending the fee and VAT it already has changes nothing, so the clerk may.
    expect((await call("PATCH", `/warranty-invoices/${id}`, { fee: 1000, addVat: false, notes: "Same fee" }, clerk)).statusCode).toBe(200)
    expect((await call("POST", `/warranty-invoices/${id}/finalize`)).json().error.code).toBe("WARRANTY_INVOICE_STATUS")
    expect((await call("POST", `/warranty-invoices/${id}/confirm-payment`)).json().error.code).toBe("CONFIRMATION_MISMATCH")
    await call("PATCH", `/warranty-invoices/${id}`, { paymentMethod: "cash" })
    expect((await call("POST", `/warranty-invoices/${id}/confirm-payment`)).json().status).toBe("paymentConfirmed")
    expect((await call("PATCH", `/warranty-invoices/${id}`, { notes: "x" })).json().error.code).toBe("WARRANTY_INVOICE_STATUS")
    expect((await call("POST", `/warranty-invoices/${id}/cancel`, { reason: "Test done" })).json().status).toBe("cancelled")
  })

  it("keeps every step in the claim's history and lists its invoices", async () => {
    const actions = (await db.troubleshootEvent.findMany({ where: { troubleshootId: claimId }, orderBy: { id: "asc" }, select: { action: true } })).map((e) => e.action)
    expect(actions.slice(-8)).toEqual(["invoiceCreated", "invoiced", "issued", "emailSent", "invoiceCancelled", "invoiceCreated", "paymentConfirmed", "invoiceCancelled"])
    const claim = (await call("GET", `/troubleshoots/${claimId}`)).json()
    expect(claim.invoices.map((invoice: { status: string }) => invoice.status)).toEqual(["cancelled", "cancelledAfterFinalized"])
    const list = (await call("GET", `/warranty-invoices?q=${encodeURIComponent(`TEST-${stamp}`)}`, undefined, viewer)).json()
    expect(list.total).toBe(2)
  })
})
