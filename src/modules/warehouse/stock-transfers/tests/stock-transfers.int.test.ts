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

// Uses ERP-DB like every integration test, and uses up this month's stock transfer, invoice and delivery note numbers.
// It sets the real STOCK_TRANSFERS approval rule to required and changes the ITEM_VERIFIER and ITEM_ISSUER dropdowns;
// afterAll puts them back.

let app: App
let user: TestUser // every stock transfer permission, and what the invoice steps need
let viewer: TestUser // can only view
let mainId: number
let replacementId: number
let branchId: number
let productId: string // quantity-tracked, 10 in Main
let serialProductId: string // serial-tracked, 3 units in Main
let customerId: string
let savedRule: Awaited<ReturnType<typeof db.approvalRule.findUnique>>
let restoreAdjustmentRule: () => Promise<void>
let restoreVerifiers: () => Promise<void>
let restoreIssuers: () => Promise<void>
const transferIds: number[] = []
const stamp = Date.now()
const serial = (n: number) => `TEST-ST-${stamp}-${n}`

beforeAll(async () => {
  app = await startApp()
  user = await signIn(app, [
    "STOCK_TRANSFERS.VIEW",
    "STOCK_TRANSFERS.CREATE",
    "STOCK_TRANSFERS.EDIT",
    "STOCK_TRANSFERS.DELETE",
    "STOCK_TRANSFERS.APPROVE",
    "STOCK_TRANSFERS.REJECT",
    "STOCK_TRANSFERS.SEND",
    "STOCK_TRANSFERS.RECEIVE",
    "PRODUCTS.ADJUST_STOCK",
    "INVOICES.CREATE",
    "INVOICES.FINALIZE",
    "INVOICES.CANCEL",
    "INVOICES.CANCEL_FINALIZED",
    "INVOICES.APPROVE_CANCEL",
    "DELIVERY_NOTES.SET_VERIFIER",
    "DELIVERY_NOTES.SET_ISSUER",
    "DELIVERY_NOTES.CANCEL",
  ])
  viewer = await signIn(app, ["STOCK_TRANSFERS.VIEW"])
  mainId = await mainWarehouseId()
  replacementId = await replacementWarehouseId()
  branchId = await mainBranchId()
  savedRule = await db.approvalRule.findUnique({ where: { id: "STOCK_TRANSFERS" } })
  await db.approvalRule.upsert({ where: { id: "STOCK_TRANSFERS" }, create: { id: "STOCK_TRANSFERS", isRequired: true }, update: { isRequired: true } })
  restoreAdjustmentRule = await keepApprovalRule("STOCK_ADJUSTMENTS", false)
  restoreVerifiers = await keepUserDropdown("ITEM_VERIFIER")
  restoreIssuers = await keepUserDropdown("ITEM_ISSUER")
  for (const code of ["ITEM_VERIFIER", "ITEM_ISSUER"]) await pickDropdownUsers(code, [user.id, viewer.id])

  const categoryId = (await db.category.create({ data: { name: `TEST-${stamp}` } })).id
  const product = (sku: string, trackingType: "quantity" | "serial") =>
    db.product.create({ data: { sku, title: "Transfer test", categoryId, warrantyMonths: 12, trackingType, price: 100 } })
  productId = (await product(`TEST-${stamp}`, "quantity")).id
  serialProductId = (await product(`TEST-${stamp}-SN`, "serial")).id
  await putStockInMain(productId, 10)
  await putStockInMain(serialProductId, 3)
  for (const n of [1, 2, 3]) await db.serialItem.create({ data: { productId: serialProductId, serialNumber: serial(n), warehouseId: mainId } })
  customerId = (await db.customer.create({ data: { code: `TEST-${stamp}`, type: "B2B", name: `Test Customer ${stamp}`, country: "LKA" } })).id
})

afterAll(async () => {
  const sku = { startsWith: `TEST-${stamp}` }
  const transfer = { stockTransferId: { in: transferIds } }
  const line = { stockTransferItem: transfer }
  await db.stockTransferSerialItem.deleteMany({ where: line })
  await db.stockTransferShipmentItem.deleteMany({ where: line })
  await db.stockTransferReceiptItem.deleteMany({ where: line })
  await db.stockTransferShipment.deleteMany({ where: transfer })
  await db.stockTransferReceipt.deleteMany({ where: transfer })
  await db.serialItemMovement.deleteMany({ where: { serialItem: { product: { sku } } } })
  await db.serialItem.deleteMany({ where: { product: { sku } } })
  await db.stockAdjustment.deleteMany({ where: { product: { sku } } })
  await db.stockMovement.deleteMany({ where: { product: { sku } } })
  await db.stockTransferItem.deleteMany({ where: transfer })
  await db.stockTransfer.deleteMany({ where: { id: { in: transferIds } } })
  await db.approval.deleteMany({ where: { screen: "STOCK_TRANSFERS", documentId: { in: transferIds } } })
  const orders = await db.salesOrder.findMany({ where: { quotation: { customerId } }, select: { id: true } })
  await db.deliveryNote.deleteMany({ where: { invoice: { customerId } } })
  await db.invoiceItem.deleteMany({ where: { invoice: { customerId } } })
  await db.invoice.deleteMany({ where: { customerId } })
  await db.quotation.deleteMany({ where: { customerId } })
  await db.salesOrder.deleteMany({ where: { id: { in: orders.map((order) => order.id) } } })
  await db.customer.deleteMany({ where: { id: customerId } })
  await db.stockLevel.deleteMany({ where: { product: { sku } } })
  await db.product.deleteMany({ where: { sku } })
  await db.category.deleteMany({ where: { name: `TEST-${stamp}` } })
  if (savedRule) await db.approvalRule.update({ where: { id: savedRule.id }, data: savedRule })
  else await db.approvalRule.deleteMany({ where: { id: "STOCK_TRANSFERS" } })
  await restoreAdjustmentRule()
  await restoreVerifiers()
  await restoreIssuers()
  await cleanupTestUsers()
  await app.close()
})

const call = (method: "POST" | "PATCH", url: string, payload: object = {}, who = user) =>
  app.inject({ method, url: `/api/v1/stock-transfers${url}`, headers: { cookie: who.cookie }, payload })

async function create(items: object[], from = mainId, to = replacementId) {
  const res = await call("POST", "", { fromWarehouseId: from, toWarehouseId: to, items })
  if (res.statusCode === 201) transferIds.push(res.json().id)
  return res
}

/** The product's figures: available, committed, in transit, and on hand / reserved in Main and Replacement. */
async function figures(id = productId) {
  const product = await db.product.findUniqueOrThrow({ where: { id }, select: { stockAvailable: true, stockCommitted: true, stockInTransit: true } })
  const levels = await db.stockLevel.findMany({ where: { productId: id }, select: { warehouseId: true, onHand: true, reserved: true } })
  const at = (warehouseId: number) => levels.find((level) => level.warehouseId === warehouseId) ?? { onHand: 0, reserved: 0 }
  return {
    available: product.stockAvailable,
    committed: product.stockCommitted,
    inTransit: product.stockInTransit,
    main: { onHand: at(mainId).onHand, reserved: at(mainId).reserved },
    replacement: { onHand: at(replacementId).onHand, reserved: at(replacementId).reserved },
  }
}

const expectStockRight = async () => expect(await checkStock([productId, serialProductId])).toEqual([])

describe("a stock transfer's life", () => {
  let id: number
  let lineId: number

  it("reserves its lines in the source when made, and waits for approval", async () => {
    const res = await create([{ productId, quantity: 4 }])
    expect(res.statusCode).toBe(201)
    expect(res.json()).toMatchObject({
      stockTransferNumber: expect.stringMatching(/^ST\d{2}[A-Z]{3}\d{2}\d{6}$/),
      status: "pending",
      branchId,
      items: [{ lineNo: 1, productId, quantity: 4, sentQuantity: 0, receivedQuantity: 0, invoiceId: null }],
      approvals: [],
    })
    id = res.json().id
    lineId = res.json().items[0].id
    expect(await figures()).toMatchObject({ available: 6, main: { onHand: 10, reserved: 4 } })
    const movement = await db.stockMovement.findFirstOrThrow({ where: { stockTransferId: id } })
    expect(movement).toMatchObject({ kind: "reserved", warehouseId: mainId, quantity: -4, balanceAfter: 6 })
    await expectStockRight()
  })

  it("refuses more than is available, two equal warehouses, and a viewer", async () => {
    expect((await create([{ productId, quantity: 7 }])).json().error.code).toBe("NOT_ENOUGH_STOCK")
    expect((await create([{ productId, quantity: 1 }], mainId, mainId)).statusCode).toBe(400)
    expect((await call("POST", "", { fromWarehouseId: mainId, toWarehouseId: replacementId, items: [{ productId, quantity: 1 }] }, viewer)).statusCode).toBe(403)
  })

  it("keeps reserved stock from leaving another way: a stock adjustment can take only free stock", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/api/v1/products/${productId}/stock-adjustments`,
      headers: { cookie: user.cookie },
      payload: { warehouseId: mainId, quantity: -7, reason: "Test" },
    })
    expect(res.json().error).toMatchObject({ code: "NOT_ENOUGH_STOCK", message: expect.stringMatching(/free in Main/) })
  })

  it("gives back the difference when edited down", async () => {
    const res = await call("PATCH", `/${id}`, { items: [{ productId, quantity: 3 }] })
    expect(res.json()).toMatchObject({ status: "pending", items: [{ quantity: 3 }] })
    lineId = res.json().items[0].id
    expect(await figures()).toMatchObject({ available: 7, main: { reserved: 3 } })
    await expectStockRight()
  })

  it("gives everything back when rejected; can't be sent; resubmitting reserves again", async () => {
    const rejected = await call("POST", `/${id}/reject`, { reason: "Wrong warehouse" })
    expect(rejected.json()).toMatchObject({ status: "rejected", approvals: [{ decision: "rejected", reason: "Wrong warehouse" }] })
    expect(await figures()).toMatchObject({ available: 10, main: { reserved: 0 } })
    expect((await call("POST", `/${id}/shipments`, { items: [{ stockTransferItemId: lineId, quantity: 1 }] })).json().error.code).toBe("STOCK_TRANSFER_STATUS")

    const resubmitted = await call("PATCH", `/${id}`, { remarks: "Right this time" })
    expect(resubmitted.json()).toMatchObject({ status: "pending", remarks: "Right this time" })
    expect(await figures()).toMatchObject({ available: 7, main: { reserved: 3 } })
    await expectStockRight()
  })

  it("approves without moving stock", async () => {
    const res = await call("POST", `/${id}/approve`)
    expect(res.json().status).toBe("approved")
    expect(await figures()).toMatchObject({ available: 7, main: { reserved: 3 } })
    expect((await call("POST", `/${id}/approve`)).json().error.code).toBe("STOCK_TRANSFER_NOT_PENDING")
  })

  it("sends a shipment: out of the source, in transit; then it can't be cancelled", async () => {
    const tooMany = await call("POST", `/${id}/shipments`, { items: [{ stockTransferItemId: lineId, quantity: 4 }] })
    expect(tooMany.json().error.code).toBe("STOCK_TRANSFER_QUANTITY")
    const res = await call("POST", `/${id}/shipments`, { remarks: "Lorry 1", items: [{ stockTransferItemId: lineId, quantity: 2 }] })
    expect(res.statusCode).toBe(201)
    expect(res.json()).toMatchObject({
      status: "inTransit",
      items: [{ sentQuantity: 2, receivedQuantity: 0 }],
      shipments: [{ shipmentNo: 1, remarks: "Lorry 1", items: [{ stockTransferItemId: lineId, quantity: 2 }] }],
    })
    expect(await figures()).toMatchObject({ available: 7, inTransit: 2, main: { onHand: 8, reserved: 1 } })
    expect((await call("POST", `/${id}/cancel`, { reason: "Changed my mind" })).json().error.code).toBe("STOCK_TRANSFER_NOT_CANCELLABLE")
    expect((await call("PATCH", `/${id}`, { remarks: "Too late" })).json().error.code).toBe("STOCK_TRANSFER_NOT_EDITABLE")
    await expectStockRight()
  })

  it("receives at most what is in transit; the goods are available in the destination", async () => {
    expect((await call("POST", `/${id}/receipts`, { items: [{ stockTransferItemId: lineId, quantity: 3 }] })).json().error.code).toBe(
      "STOCK_TRANSFER_QUANTITY",
    )
    const res = await call("POST", `/${id}/receipts`, { items: [{ stockTransferItemId: lineId, quantity: 2 }] })
    expect(res.json()).toMatchObject({ status: "inTransit", items: [{ sentQuantity: 2, receivedQuantity: 2 }], receipts: [{ receiptNo: 1 }] })
    expect(await figures()).toMatchObject({ available: 9, inTransit: 0, main: { onHand: 8, reserved: 1 }, replacement: { onHand: 2, reserved: 0 } })
    await expectStockRight()
  })

  it("completes once every line is fully sent and received", async () => {
    await call("POST", `/${id}/shipments`, { items: [{ stockTransferItemId: lineId, quantity: 1 }] })
    const res = await call("POST", `/${id}/receipts`, { items: [{ stockTransferItemId: lineId, quantity: 1 }] })
    expect(res.json()).toMatchObject({ status: "completed", shipments: [{ shipmentNo: 1 }, { shipmentNo: 2 }], receipts: [{ receiptNo: 1 }, { receiptNo: 2 }] })
    expect(await figures()).toMatchObject({ available: 10, inTransit: 0, main: { onHand: 7, reserved: 0 }, replacement: { onHand: 3 } })
    const kinds = await db.stockMovement.findMany({ where: { stockTransferId: id }, select: { kind: true }, orderBy: { id: "asc" } })
    expect(new Set(kinds.map((movement) => movement.kind))).toEqual(new Set(["reserved", "unreserved", "sent", "transferReceived"]))
    await expectStockRight()
  })

  it("cancels one nothing was sent of, giving its stock back", async () => {
    const made = await create([{ productId, quantity: 2 }])
    const res = await call("POST", `/${made.json().id}/cancel`, { reason: "Not needed" })
    expect(res.json()).toMatchObject({ status: "cancelled", cancelReason: "Not needed", cancelledBy: user.id })
    expect(await figures()).toMatchObject({ available: 10, main: { reserved: 0 } })
    await expectStockRight()
  })

  it("lists transfers by warehouse and finds one by its number", async () => {
    const number = (await db.stockTransfer.findUniqueOrThrow({ where: { id } })).stockTransferNumber
    const res = await app.inject({ url: `/api/v1/stock-transfers?q=${number}&warehouseId=${replacementId}`, headers: { cookie: viewer.cookie } })
    expect(res.json()).toMatchObject({ data: [{ id, stockTransferNumber: number }], total: 1 })
  })
})

describe("a serial product on a transfer", () => {
  let id: number
  let lineId: number

  beforeAll(async () => {
    const res = await create([{ productId: serialProductId, quantity: 2 }])
    id = res.json().id
    lineId = res.json().items[0].id
    await call("POST", `/${id}/approve`)
  })

  // Transfers move quantities only: the units keep the warehouse they were last seen in until a scan records another.
  it("sends and receives a count, leaving the units as they are", async () => {
    const unitsBefore = await db.serialItem.findMany({ where: { productId: serialProductId }, orderBy: { id: "asc" }, select: { status: true, warehouseId: true } })

    const sent = await call("POST", `/${id}/shipments`, { items: [{ stockTransferItemId: lineId, quantity: 2 }] })
    expect(sent.statusCode).toBe(201)
    expect(await figures(serialProductId)).toMatchObject({ main: { onHand: 1 }, inTransit: 2 })
    await expectStockRight()

    const received = await call("POST", `/${id}/receipts`, { items: [{ stockTransferItemId: lineId, quantity: 2 }] })
    expect(received.json().status).toBe("completed")
    expect(await figures(serialProductId)).toMatchObject({ available: 3, main: { onHand: 1 }, replacement: { onHand: 2 } })
    await expectStockRight()

    const unitsAfter = await db.serialItem.findMany({ where: { productId: serialProductId }, orderBy: { id: "asc" }, select: { status: true, warehouseId: true } })
    expect(unitsAfter).toEqual(unitsBefore)
  })

  it("refuses serial numbers sent with a count", async () => {
    const res = await create([{ productId: serialProductId, quantity: 1 }])
    await call("POST", `/${res.json().id}/approve`)
    const sent = await call("POST", `/${res.json().id}/shipments`, { items: [{ stockTransferItemId: res.json().items[0].id, quantity: 1, serialNumbers: [serial(1)] }] })
    expect(sent.statusCode).toBe(400)
    await call("POST", `/${res.json().id}/cancel`, { reason: "Test done" })
  })
})

describe("moving an invoice's stock", () => {
  /** A finalized invoice for `quantity` of the quantity product, with its draft delivery note. */
  async function finalizedInvoice(quantity: number) {
    const quotation = await db.quotation.create({
      data: {
        quotationNumber: `TEST-QT-${stamp}-${quantity}-${Math.random()}`,
        salesOrderId: (await db.salesOrder.create({ data: { orderNumber: `TEST-SO-${stamp}-${Math.random()}`, branchId } })).id,
        customerId,
        salesManagerId: user.id,
        quotationDate: new Date(),
        status: "paymentConfirmed",
        grandTotal: 100 * quantity,
        branchId,
      },
    })
    const draft = await app.inject({
      method: "POST",
      url: "/api/v1/invoices",
      headers: { cookie: user.cookie },
      payload: { quotationId: quotation.id, paymentMethod: "cash", dueDate: "2026-12-31", items: [{ productId, quantity, unitPrice: 100 }] },
    })
    expect(draft.statusCode).toBe(201)
    const invoiceId: number = draft.json().id
    await db.invoice.update({ where: { id: invoiceId }, data: { itemPreparerId: user.id, status: "prepared" } }) // a sale is finalized once prepared
    expect((await app.inject({ method: "POST", url: `/api/v1/invoices/${invoiceId}/finalize`, headers: { cookie: user.cookie } })).statusCode).toBe(200)
    return invoiceId
  }

  const deliveryNote = (invoiceId: number) => db.deliveryNote.findFirstOrThrow({ where: { invoiceId } })
  const setOnNote = async (invoiceId: number, action: "verifier" | "issuer", payload: object) =>
    app.inject({ method: "POST", url: `/api/v1/delivery-notes/${(await deliveryNote(invoiceId)).id}/${action}`, headers: { cookie: user.cookie }, payload })

  it("keeps the goods committed to the invoice all the way, and its delivery note waits for them", async () => {
    const invoiceId = await finalizedInvoice(2)
    const before = await figures()
    expect(before).toMatchObject({ committed: 2 })

    expect((await create([{ productId, quantity: 3, invoiceId }])).json().error.code).toBe("STOCK_TRANSFER_QUANTITY")
    const made = await create([{ productId, quantity: 2, invoiceId }])
    expect(made.statusCode).toBe(201)
    const { id } = made.json()
    const lineId = made.json().items[0].id
    // From the commitment, not from available stock.
    expect(await figures()).toMatchObject({ available: before.available, committed: 0, main: { reserved: 2 } })
    expect((await create([{ productId, quantity: 1, invoiceId }])).json().error.code).toBe("STOCK_TRANSFER_QUANTITY")

    // The delivery note can't be verified or issued while its goods are on the transfer.
    const early = await setOnNote(invoiceId, "verifier", { userId: user.id, warehouseId: mainId })
    expect(early.json().error.code).toBe("INVOICE_STOCK_ON_TRANSFER")

    await call("POST", `/${id}/approve`)
    await call("POST", `/${id}/shipments`, { items: [{ stockTransferItemId: lineId, quantity: 2 }] })
    expect(await figures()).toMatchObject({ available: before.available, committed: 0, inTransit: 2 })
    await call("POST", `/${id}/receipts`, { items: [{ stockTransferItemId: lineId, quantity: 2 }] })
    expect(await figures()).toMatchObject({ available: before.available, committed: 2, inTransit: 0, replacement: { onHand: before.replacement.onHand + 2 } })
    await expectStockRight()

    // Now it is issued from where the goods arrived.
    expect((await setOnNote(invoiceId, "verifier", { userId: user.id, warehouseId: replacementId })).statusCode).toBe(200)
    expect((await setOnNote(invoiceId, "issuer", { userId: viewer.id })).json().status).toBe("issued")
    expect(await figures()).toMatchObject({ committed: 0, replacement: { onHand: before.replacement.onHand } })
    await expectStockRight()
  })

  it("lets the invoice be cancelled meanwhile: only what is still committed is released, the rest when the transfer gives it back", async () => {
    const invoiceId = await finalizedInvoice(2)
    const before = await figures()
    const made = await create([{ productId, quantity: 1, invoiceId }])
    const { id } = made.json()

    const invoices = (url: string, payload?: object) => app.inject({ method: "POST", url: `/api/v1/invoices/${invoiceId}${url}`, headers: { cookie: user.cookie }, payload })
    const noteId = (await deliveryNote(invoiceId)).id
    const noteCancelled = await app.inject({ method: "POST", url: `/api/v1/delivery-notes/${noteId}/cancel`, headers: { cookie: user.cookie }, payload: { reason: "Test" } })
    expect(noteCancelled.json().status).toBe("cancelled")
    let cancelled = await invoices("/cancel", { reason: "Test" })
    // Whether invoice cancellations need approval is the admin's setting (Admin → Approvals).
    if (cancelled.json().cancelRequestedAt && cancelled.json().status === "finalized") cancelled = await invoices("/cancel/approve")
    expect(cancelled.json().status).toBe("cancelledAfterFinalized")
    // One was still committed and is released; the other is on the transfer.
    expect(await figures()).toMatchObject({ available: before.available + 1, committed: before.committed - 2, main: { reserved: 1 } })
    await expectStockRight()

    await call("POST", `/${id}/cancel`, { reason: "Invoice cancelled" })
    expect(await figures()).toMatchObject({ available: before.available + 2, main: { reserved: 0 } })
    const lastKind = await db.stockMovement.findFirstOrThrow({ where: { stockTransferId: id }, orderBy: { id: "desc" }, select: { kind: true } })
    expect(lastKind.kind).toBe("unreserved")
    await expectStockRight()
  })

  it("refuses a line for an invoice that isn't finalized", async () => {
    const invoice = await db.invoice.findFirstOrThrow({ where: { customerId, status: "cancelledAfterFinalized" } })
    expect((await create([{ productId, quantity: 1, invoiceId: invoice.id }])).json().error.code).toBe("STOCK_TRANSFER_INVOICE")
  })
})

describe("a create sent twice with one Idempotency-Key", () => {
  it("makes one transfer and reserves its stock once, one after the other or at the same instant", async () => {
    const send = async (key: string) => {
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/stock-transfers",
        headers: { cookie: user.cookie, "idempotency-key": key },
        payload: { fromWarehouseId: mainId, toWarehouseId: replacementId, items: [{ productId, quantity: 1 }] },
      })
      if (res.statusCode === 201) transferIds.push(res.json().id)
      return res
    }
    const before = await figures()

    const key = crypto.randomUUID()
    const first = await send(key)
    const again = await send(key)
    expect([first.statusCode, again.statusCode]).toEqual([201, 201])
    expect(again.json()).toEqual(first.json())

    const together = crypto.randomUUID()
    const [a, b] = await Promise.all([send(together), send(together)])
    expect([a.statusCode, b.statusCode]).toEqual([201, 201])
    expect(a.json().id).toBe(b.json().id)

    expect(await db.stockTransfer.count({ where: { requestKey: { in: [key, together] } } })).toBe(2)
    expect(await db.stockMovement.count({ where: { stockTransferId: { in: [first.json().id, a.json().id] } } })).toBe(2)
    expect((await figures()).main.reserved).toBe(before.main.reserved + 2)
    await expectStockRight()
  })
})

describe("a shipment or receipt saved twice with one Idempotency-Key", () => {
  let id: number
  let lineId: number

  const batch = (kind: "shipments" | "receipts", quantity: number, key?: string) =>
    app.inject({
      method: "POST",
      url: `/api/v1/stock-transfers/${id}/${kind}`,
      headers: key ? { cookie: user.cookie, "idempotency-key": key } : { cookie: user.cookie },
      payload: { items: [{ stockTransferItemId: lineId, quantity }] },
    })

  const movements = (kind: "sent" | "transferReceived") => db.stockMovement.count({ where: { stockTransferId: id, kind } })

  beforeAll(async () => {
    // The earlier tests leave too little free stock in Main: add 4, as a worker would.
    const added = await app.inject({
      method: "POST",
      url: `/api/v1/products/${productId}/stock-adjustments`,
      headers: { cookie: user.cookie },
      payload: { warehouseId: mainId, quantity: 4, reason: "Test" },
    })
    expect(added.statusCode).toBe(200)
    const made = await create([{ productId, quantity: 4 }])
    expect(made.statusCode).toBe(201)
    id = made.json().id
    lineId = made.json().items[0].id
    expect((await call("POST", `/${id}/approve`)).json().status).toBe("approved")
  })

  it("sends each shipment once: no key as before, one key twice in a row or at once, and another key's shipment too", async () => {
    const start = await figures()

    expect((await batch("shipments", 1)).statusCode).toBe(201)

    const key = crypto.randomUUID()
    const first = await batch("shipments", 1, key)
    const again = await batch("shipments", 1, key)
    expect([first.statusCode, again.statusCode]).toEqual([201, 201])
    expect(again.json()).toEqual(first.json())

    const together = crypto.randomUUID()
    const [a, b] = await Promise.all([batch("shipments", 1, together), batch("shipments", 1, together)])
    expect([a.statusCode, b.statusCode]).toEqual([201, 201])

    const other = await batch("shipments", 1, crypto.randomUUID())
    expect(other.json()).toMatchObject({ items: [{ sentQuantity: 4, receivedQuantity: 0 }] })
    expect(other.json().shipments.map((shipment: { shipmentNo: number }) => shipment.shipmentNo)).toEqual([1, 2, 3, 4])

    expect(await db.stockTransferShipment.count({ where: { requestKey: { in: [key, together] } } })).toBe(2)
    expect(await movements("sent")).toBe(4)
    expect(await figures()).toMatchObject({
      inTransit: start.inTransit + 4,
      main: { onHand: start.main.onHand - 4, reserved: start.main.reserved - 4 },
    })
    await expectStockRight()
  })

  it("receives each receipt once the same way, and completes on the last real one", async () => {
    const start = await figures()

    expect((await batch("receipts", 1)).statusCode).toBe(201)

    const key = crypto.randomUUID()
    const first = await batch("receipts", 1, key)
    const again = await batch("receipts", 1, key)
    expect([first.statusCode, again.statusCode]).toEqual([201, 201])
    expect(again.json()).toEqual(first.json())

    const together = crypto.randomUUID()
    const [a, b] = await Promise.all([batch("receipts", 1, together), batch("receipts", 1, together)])
    expect([a.statusCode, b.statusCode]).toEqual([201, 201])
    expect(a.json().items[0].receivedQuantity).toBe(3)

    const other = await batch("receipts", 1, crypto.randomUUID())
    expect(other.json()).toMatchObject({ status: "completed", items: [{ sentQuantity: 4, receivedQuantity: 4 }] })
    expect(other.json().receipts).toHaveLength(4)

    expect(await db.stockTransferReceipt.count({ where: { requestKey: { in: [key, together] } } })).toBe(2)
    expect(await movements("transferReceived")).toBe(4)
    expect(await figures()).toMatchObject({
      inTransit: start.inTransit - 4,
      available: start.available + 4,
      main: start.main,
      replacement: { onHand: start.replacement.onHand + 4 },
    })
    await expectStockRight()
  })
})
