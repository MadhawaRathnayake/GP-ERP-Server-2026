import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { App } from "#app.js"
import { db } from "#core/db.js"
import { checkStock } from "#modules/warehouse/stock/stock.service.js"
import { cleanupTestUsers, keepApprovalRule, mainWarehouseId, replacementWarehouseId, signIn, startApp, type TestUser } from "#test/helpers.js"

// Uses ERP-DB like every integration test, and also uses up IR, PO and GRN numbers. Changes the real
// INTERNAL_REQUISITIONS and PURCHASE_ORDERS approval rules; afterAll puts them back.

const SCREENS = ["INTERNAL_REQUISITIONS", "PURCHASE_ORDERS"] as const

let app: App
let user: TestUser // every IR, PO and GRN permission
let supplierId: string
let productId: string // counted by quantity
let serialProductId: string // tracked by serial number
const restoreRules: (() => Promise<void>)[] = []
const stamp = Date.now()
const serial = (n: number) => `TEST-GRN-${stamp}-${n}`

beforeAll(async () => {
  app = await startApp()
  user = await signIn(app, [
    "INTERNAL_REQUISITIONS.VIEW",
    "INTERNAL_REQUISITIONS.CREATE",
    "INTERNAL_REQUISITIONS.APPROVE",
    "INTERNAL_REQUISITIONS.CANCEL",
    "PURCHASE_ORDERS.VIEW",
    "PURCHASE_ORDERS.CREATE",
    "PURCHASE_ORDERS.CANCEL",
    "GOODS_RECEIVED_NOTES.VIEW",
    "GOODS_RECEIVED_NOTES.CREATE",
    "GOODS_RECEIVED_NOTES.EDIT",
    "GOODS_RECEIVED_NOTES.COMPLETE",
    "GOODS_RECEIVED_NOTES.CANCEL",
    "GOODS_RECEIVED_NOTES.ADD_SERIALS",
  ])
  // IRs and POs are approved on save, so each test starts from an approved order.
  for (const screen of SCREENS) restoreRules.push(await keepApprovalRule(screen, false))
  // Test rows' names and codes start with TEST-, so afterAll can remove them.
  const categoryId = (await db.category.create({ data: { name: `TEST-${stamp}` } })).id
  const product = (sku: string, trackingType: "quantity" | "serial") =>
    db.product.create({ data: { sku, title: `Test Product ${sku}`, categoryId, warrantyMonths: 12, trackingType } })
  productId = (await product(`TEST-${stamp}`, "quantity")).id
  serialProductId = (await product(`TEST-${stamp}-SN`, "serial")).id
  supplierId = (await db.supplier.create({ data: { code: `TEST-${stamp}`, name: `Test Supplier ${stamp}`, country: "LKA" } })).id
  mainId = await mainWarehouseId()
})

afterAll(async () => {
  for (const restore of restoreRules) await restore()
  const byRequisition = { internalRequisition: { supplierId } }
  const ids = async <T extends { id: number }>(rows: Promise<T[]>) => (await rows).map((row) => row.id)
  const orders = await ids(db.purchaseOrder.findMany({ where: byRequisition, select: { id: true } }))
  const requisitions = await ids(db.internalRequisition.findMany({ where: { supplierId }, select: { id: true } }))
  const units = { serialItem: { productId: serialProductId } }
  await db.serialItemMovement.deleteMany({ where: units })
  await db.serialItemAccessory.deleteMany({ where: units })
  await db.serialItem.deleteMany({ where: { productId: serialProductId } })
  await db.approval.deleteMany({ where: { screen: "PURCHASE_ORDERS", documentId: { in: orders } } })
  await db.approval.deleteMany({ where: { screen: "INTERNAL_REQUISITIONS", documentId: { in: requisitions } } })
  // Before the GRNs: the stock movements of their deliveries and serials point to them.
  await db.stockMovement.deleteMany({ where: { OR: [{ goodsReceivedNote: byRequisition }, { product: { sku: { startsWith: `TEST-${stamp}` } } }] } })
  await db.stockLevel.deleteMany({ where: { product: { sku: { startsWith: `TEST-${stamp}` } } } })
  await db.goodsReceivedNoteDeliveryItem.deleteMany({ where: { delivery: { goodsReceivedNote: byRequisition } } })
  await db.goodsReceivedNoteDelivery.deleteMany({ where: { goodsReceivedNote: byRequisition } })
  await db.goodsReceivedNoteItem.deleteMany({ where: { goodsReceivedNote: byRequisition } })
  await db.goodsReceivedNote.deleteMany({ where: byRequisition })
  await db.purchaseOrderItem.deleteMany({ where: { purchaseOrder: byRequisition } })
  await db.purchaseOrder.deleteMany({ where: byRequisition })
  await db.internalRequisitionItem.deleteMany({ where: { internalRequisition: { supplierId } } })
  await db.internalRequisition.deleteMany({ where: { supplierId } })
  await db.supplier.deleteMany({ where: { code: `TEST-${stamp}` } })
  await db.product.deleteMany({ where: { sku: { startsWith: `TEST-${stamp}` } } })
  await db.category.deleteMany({ where: { name: `TEST-${stamp}` } })
  await cleanupTestUsers()
  await app.close()
})

const send = (method: "GET" | "POST" | "PUT", url: string, payload?: object) =>
  app.inject({ method, url: `/api/v1${url}`, headers: { cookie: user.cookie }, ...(payload && { payload }) })

const stockAvailable = async (id: string) => (await db.product.findUniqueOrThrow({ where: { id }, select: { stockAvailable: true } })).stockAvailable

/** An approved IR (international, or local with an approved PO) for 8 of the counted product and 3 serial ones. */
async function approvedOrder(isInternational = false) {
  const items = [
    { productId, quantity: 8 },
    { productId: serialProductId, quantity: 3 },
  ]
  const ir = await send("POST", "/internal-requisitions", { supplierId, isInternational, items })
  expect(ir.json().status).toBe("approved")
  const irId: number = ir.json().id
  if (isInternational) return { irId, poId: null }
  const lines = items.map((item) => ({ ...item, unitPrice: 100 }))
  const po = await send("POST", "/purchase-orders", { internalRequisitionId: irId, supplierId, items: lines })
  expect(po.json().status).toBe("approved")
  return { irId, poId: po.json().id as number }
}

let mainId: number // the Main warehouse, where the goods arrive
// A function: the product ids are set in beforeAll.
const delivery = (counted: number, serials: number, more: object = {}) => ({
  warehouseId: mainId,
  supplierInvoiceNumber: "INV-1",
  items: [
    { productId, quantity: counted, remarks: counted === 0 ? null : "Boxes intact" },
    { productId: serialProductId, quantity: serials },
  ],
  ...more,
})

/** The draft GRN of an approved order, made through its PO (local) or its IR (international). */
async function draftOf(order: { irId: number; poId: number | null }) {
  const url = order.poId ? `/purchase-orders/${order.poId}/goods-received-note` : `/internal-requisitions/${order.irId}/goods-received-note`
  const res = await send("POST", url)
  expect(res.statusCode).toBe(201)
  return res.json().id as number
}

describe("goods received notes", () => {
  let irId: number
  let poId: number | null
  let id: number

  it("makes a draft GRN from the approved PO, which becomes grnCreated", async () => {
    const order = await approvedOrder()
    irId = order.irId
    poId = order.poId
    id = await draftOf(order)
    const res = await send("GET", `/goods-received-notes/${id}`)
    expect(res.json()).toMatchObject({
      grnNumber: expect.stringMatching(/^GR\d{2}[A-Z]{3}01\d{6}$/),
      status: "draft",
      items: [
        { productId, orderedQuantity: 8, receivedQuantity: 0, shortQuantity: 8, excessQuantity: 0 },
        { productId: serialProductId, orderedQuantity: 3, receivedQuantity: 0, shortQuantity: 3 },
      ],
      deliveries: [],
    })
    expect((await db.purchaseOrder.findUniqueOrThrow({ where: { id: poId! } })).status).toBe("grnCreated")
    expect((await db.internalRequisition.findUniqueOrThrow({ where: { id: irId } })).status).toBe("poCreated")
  })

  it("allows one GRN per order", async () => {
    const res = await send("POST", `/purchase-orders/${poId}/goods-received-note`)
    expect(res.json().error.code).toBe("GOODS_RECEIVED_NOTE_SOURCE")
  })

  it("enters a delivery on the draft without touching stock", async () => {
    const res = await send("POST", `/goods-received-notes/${id}/deliveries`, { receivedDate: "2026-11-10", ...delivery(5, 2) })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ status: "draft", deliveries: [{ deliveryNo: 1, stockedAt: null }], items: [{ receivedQuantity: 5, stockedQuantity: 0 }, {}] })
    expect(await stockAvailable(productId)).toBe(0)
  })

  it("refuses an excess without a reason, and takes it with one", async () => {
    const refused = await send("PUT", `/goods-received-notes/${id}/deliveries/1`, delivery(9, 2))
    expect(refused.json().error.code).toBe("GOODS_RECEIVED_NOTE_QUANTITY")
    const res = await send("PUT", `/goods-received-notes/${id}/deliveries/1`, {
      ...delivery(9, 2),
      items: [{ productId, quantity: 9, excessReason: "One free unit" }, { productId: serialProductId, quantity: 2 }],
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().items[0]).toMatchObject({ receivedQuantity: 9, excessQuantity: 1, excessReason: "One free unit" })
    await send("PUT", `/goods-received-notes/${id}/deliveries/1`, delivery(5, 2))
  })

  it("refuses to cancel the PO while its GRN is alive, naming it", async () => {
    const res = await send("POST", `/purchase-orders/${poId}/cancel`, { reason: "Changed our mind" })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.message).toMatch(/has already been created\. Cancel it before cancelling this purchase order\./)
  })

  it("puts the entered goods in stock when marked partially completed", async () => {
    const res = await send("POST", `/goods-received-notes/${id}/mark-partially-completed`)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ status: "partiallyCompleted", items: [{ stockedQuantity: 5 }, { stockedQuantity: 2 }] })
    expect(await stockAvailable(productId)).toBe(5)
    expect(await stockAvailable(serialProductId)).toBe(2)
    expect(await checkStock([productId, serialProductId])).toEqual([])
  })

  it("refuses to cancel a GRN whose goods are in stock", async () => {
    const res = await send("POST", `/goods-received-notes/${id}/cancel`, { reason: "Mistake" })
    expect(res.json().error.code).toBe("GOODS_RECEIVED_NOTE_STATUS")
  })

  it("moves the stock with an edited delivery: fewer, then another warehouse", async () => {
    const fewer = await send("PUT", `/goods-received-notes/${id}/deliveries/1`, delivery(4, 2))
    expect(fewer.statusCode).toBe(200)
    expect(await stockAvailable(productId)).toBe(4)

    const replacementId = await replacementWarehouseId()
    const moved = await send("PUT", `/goods-received-notes/${id}/deliveries/1`, delivery(5, 2, { warehouseId: replacementId }))
    expect(moved.statusCode).toBe(200)
    const levels = await db.stockLevel.findMany({ where: { productId }, select: { warehouseId: true, onHand: true } })
    expect(levels).toEqual(expect.arrayContaining([{ warehouseId: mainId, onHand: 0 }, { warehouseId: replacementId, onHand: 5 }]))
    expect(await checkStock([productId, serialProductId])).toEqual([])
    await send("PUT", `/goods-received-notes/${id}/deliveries/1`, delivery(5, 2))
  })

  it("adds serials to goods already in stock; refuses more than are missing", async () => {
    const tooMany = await send("POST", `/goods-received-notes/${id}/serials`, {
      warehouseId: mainId,
      productId: serialProductId,
      units: [{ serialNumber: serial(1) }, { serialNumber: serial(2) }, { serialNumber: serial(3) }],
    })
    expect(tooMany.json().error.code).toBe("GOODS_RECEIVED_NOTE_SERIALS")
    const res = await send("POST", `/goods-received-notes/${id}/serials`, {
      warehouseId: mainId,
      productId: serialProductId,
      units: [{ serialNumber: serial(1) }, { serialNumber: serial(2) }],
    })
    expect(res.json()).toMatchObject({ missesSerials: false, items: [{}, { serialsEntered: 2, serialsMissing: 0 }] })
  })

  it("refuses to take back fewer units than have serial numbers", async () => {
    const res = await send("PUT", `/goods-received-notes/${id}/deliveries/1`, delivery(5, 1))
    expect(res.json().error.code).toBe("GOODS_RECEIVED_NOTE_STOCK")
  })

  it("refuses to complete while goods are short, then completes once everything arrived", async () => {
    expect((await send("POST", `/goods-received-notes/${id}/complete`)).json().error.code).toBe("GOODS_RECEIVED_NOTE_QUANTITY")
    const later = await send("POST", `/goods-received-notes/${id}/deliveries`, delivery(3, 1, { supplierInvoiceNumber: "INV-2" }))
    expect(later.json().deliveries[1].stockedAt).toBeNull()
    expect(await stockAvailable(productId)).toBe(5)
    const res = await send("POST", `/goods-received-notes/${id}/complete`)
    expect(res.json()).toMatchObject({ status: "completed", missesSerials: true })
    expect(res.json().deliveries[1].stockedAt).not.toBeNull()
    expect(await stockAvailable(productId)).toBe(8)
  })

  it("lists and finds a GRN by a supplier invoice number", async () => {
    const res = await send("GET", `/goods-received-notes?q=INV-2&supplierId=${supplierId}`)
    expect(res.json()).toMatchObject({ total: 1, data: [{ id, status: "completed" }] })
  })
})

describe("an international order's GRN", () => {
  it("is made from the IR, cancelled as a draft, and then the IR can be cancelled", async () => {
    const order = await approvedOrder(true)
    const id = await draftOf(order)
    expect((await db.internalRequisition.findUniqueOrThrow({ where: { id: order.irId } })).status).toBe("grnCreated")

    const refused = await send("POST", `/internal-requisitions/${order.irId}/cancel`, { reason: "Not needed" })
    expect(refused.json().error.code).toBe("INTERNAL_REQUISITION_NOT_CANCELLABLE")

    const cancelled = await send("POST", `/goods-received-notes/${id}/cancel`, { reason: "Made by mistake" })
    expect(cancelled.json()).toMatchObject({ status: "cancelled", cancelReason: "Made by mistake" })
    const ir = await send("POST", `/internal-requisitions/${order.irId}/cancel`, { reason: "Not needed" })
    expect(ir.json().status).toBe("cancelledAfterFinalized")
  })

  it("is closed as completed incomplete with a reason", async () => {
    const order = await approvedOrder(true)
    const id = await draftOf(order)
    await send("POST", `/goods-received-notes/${id}/deliveries`, delivery(4, 0))
    await send("POST", `/goods-received-notes/${id}/mark-partially-completed`)
    const res = await send("POST", `/goods-received-notes/${id}/complete-incomplete`, { reason: "Supplier stopped the model" })
    expect(res.json()).toMatchObject({ status: "completedIncomplete", incompleteReason: "Supplier stopped the model" })
  })
})

describe("a delivery saved twice with one Idempotency-Key", () => {
  let id: number

  const addDelivery = (key?: string) =>
    app.inject({
      method: "POST",
      url: `/api/v1/goods-received-notes/${id}/deliveries`,
      headers: key ? { cookie: user.cookie, "idempotency-key": key } : { cookie: user.cookie },
      payload: delivery(1, 0),
    })
  const onHandInMain = async () =>
    (await db.stockLevel.findUnique({ where: { productId_warehouseId: { productId, warehouseId: mainId } }, select: { onHand: true } }))?.onHand ?? 0
  const movements = () => db.stockMovement.count({ where: { goodsReceivedNoteId: id, productId } })

  beforeAll(async () => {
    id = await draftOf(await approvedOrder())
    await send("POST", `/goods-received-notes/${id}/deliveries`, delivery(1, 0))
    await send("POST", `/goods-received-notes/${id}/mark-partially-completed`)
  })

  it("records each delivery once: no key as before, one key twice in a row or at once", async () => {
    const onHand = await onHandInMain()
    expect((await addDelivery()).statusCode).toBe(200)

    const key = crypto.randomUUID()
    const first = await addDelivery(key)
    const again = await addDelivery(key)
    expect(again.json()).toEqual(first.json())

    const together = crypto.randomUUID()
    const [a, b] = await Promise.all([addDelivery(together), addDelivery(together)])
    expect([a.statusCode, b.statusCode]).toEqual([200, 200])
    expect(await movements()).toBe(1)
    expect((await send("POST", `/goods-received-notes/${id}/mark-partially-completed`)).statusCode).toBe(200)

    expect(await db.goodsReceivedNoteDelivery.count({ where: { requestKey: { in: [key, together] } } })).toBe(2)
    expect(await movements()).toBe(4)
    expect(await onHandInMain()).toBe(onHand + 3)
    expect(await checkStock([productId, serialProductId])).toEqual([])
  })
})

// Commitments, transfer reservations and sold units are set straight on the test rows (and put back), so each check
// is tested on its own without making invoices or transfers.
describe("editing a delivery already in stock", () => {
  let id: number
  let replacementId: number

  const commit = (quantity: number) =>
    db.product.update({ where: { id: productId }, data: { stockCommitted: { increment: quantity }, stockAvailable: { decrement: quantity } } })
  const reserve = (quantity: number) =>
    db.stockLevel.update({
      where: { productId_warehouseId: { productId, warehouseId: mainId } },
      data: { reserved: { increment: quantity } },
    })
  const levelsOf = (id: string) => db.stockLevel.findMany({ where: { productId: id }, select: { warehouseId: true, onHand: true } })

  beforeAll(async () => {
    replacementId = await replacementWarehouseId()
    id = await draftOf(await approvedOrder())
    await send("POST", `/goods-received-notes/${id}/deliveries`, delivery(4, 2))
    await send("POST", `/goods-received-notes/${id}/mark-partially-completed`)
  })

  it("adds nothing when marked partially completed a second time", async () => {
    const movements = await db.stockMovement.count({ where: { goodsReceivedNoteId: id } })
    const again = await send("POST", `/goods-received-notes/${id}/mark-partially-completed`)
    expect(again.statusCode).toBeGreaterThanOrEqual(400)
    expect(await db.stockMovement.count({ where: { goodsReceivedNoteId: id } })).toBe(movements)
  })

  it("puts an increase into stock with one movement per product", async () => {
    const before = await db.stockMovement.count({ where: { goodsReceivedNoteId: id, productId } })
    const onHand = (await levelsOf(productId)).find((level) => level.warehouseId === mainId)?.onHand ?? 0
    const res = await send("PUT", `/goods-received-notes/${id}/deliveries/1`, delivery(6, 2))
    expect(res.statusCode).toBe(200)
    const movements = await db.stockMovement.findMany({ where: { goodsReceivedNoteId: id, productId }, orderBy: { id: "asc" } })
    expect(movements).toHaveLength(before + 1)
    expect(movements.at(-1)).toMatchObject({ quantity: 2, warehouseId: mainId })
    expect((await levelsOf(productId)).find((level) => level.warehouseId === mainId)?.onHand).toBe(onHand + 2)
    expect(await checkStock([productId, serialProductId])).toEqual([])
  })

  it("refuses a decrease while the stock is committed to an invoice", async () => {
    const available = await stockAvailable(productId)
    await commit(available)
    try {
      const res = await send("PUT", `/goods-received-notes/${id}/deliveries/1`, delivery(4, 2))
      expect(res.json().error.code).toBe("GOODS_RECEIVED_NOTE_STOCK")
    } finally {
      await commit(-available)
    }
  })

  it("refuses a decrease while the stock is reserved for a transfer", async () => {
    const level = await db.stockLevel.findUniqueOrThrow({ where: { productId_warehouseId: { productId, warehouseId: mainId } } })
    const free = level.onHand - level.reserved
    await reserve(free)
    try {
      const res = await send("PUT", `/goods-received-notes/${id}/deliveries/1`, delivery(4, 2))
      expect(res.json().error.code).toBe("GOODS_RECEIVED_NOTE_STOCK")
    } finally {
      await reserve(-free)
    }
  })

  it("moves to another warehouse while the product's stock is committed elsewhere", async () => {
    const available = await stockAvailable(productId)
    await commit(available)
    try {
      const res = await send("PUT", `/goods-received-notes/${id}/deliveries/1`, delivery(6, 2, { warehouseId: replacementId }))
      expect(res.statusCode).toBe(200)
      expect(res.json().deliveries[0].warehouseId).toBe(replacementId)
    } finally {
      await commit(-available)
    }
    await send("PUT", `/goods-received-notes/${id}/deliveries/1`, delivery(6, 2))
    expect(await checkStock([productId, serialProductId])).toEqual([])
  })

  it("refuses a warehouse move once a serial unit was sold", async () => {
    await send("POST", `/goods-received-notes/${id}/serials`, { warehouseId: mainId, productId: serialProductId, units: [{ serialNumber: serial(50) }] })
    const unit = await db.serialItem.findFirstOrThrow({ where: { serialNumber: serial(50) } })
    const invoice = await db.invoice.findFirstOrThrow({ select: { id: true } })
    await db.serialItem.update({ where: { id: unit.id }, data: { status: "sold", invoiceId: invoice.id } })
    try {
      const res = await send("PUT", `/goods-received-notes/${id}/deliveries/1`, delivery(6, 2, { warehouseId: replacementId }))
      expect(res.json().error.code).toBe("GOODS_RECEIVED_NOTE_STOCK")
    } finally {
      await db.serialItem.update({ where: { id: unit.id }, data: { status: "inStock", invoiceId: null } })
    }
  })
})

describe("making a GRN twice with one Idempotency-Key", () => {
  const make = (url: string, key: string) =>
    app.inject({ method: "POST", url: `/api/v1${url}`, headers: { cookie: user.cookie, "idempotency-key": key } })

  it("returns the same GRN from a PO", async () => {
    const { poId } = await approvedOrder()
    const key = crypto.randomUUID()
    const first = await make(`/purchase-orders/${poId}/goods-received-note`, key)
    const again = await make(`/purchase-orders/${poId}/goods-received-note`, key)
    expect(first.statusCode).toBe(201)
    expect(again.json().id).toBe(first.json().id)
  })

  it("returns the same GRN from an international IR", async () => {
    const { irId } = await approvedOrder(true)
    const key = crypto.randomUUID()
    const first = await make(`/internal-requisitions/${irId}/goods-received-note`, key)
    const again = await make(`/internal-requisitions/${irId}/goods-received-note`, key)
    expect(first.statusCode).toBe(201)
    expect(again.json().id).toBe(first.json().id)
  })
})
