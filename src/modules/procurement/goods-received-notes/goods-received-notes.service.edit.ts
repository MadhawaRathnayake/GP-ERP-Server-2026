import type { Prisma } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { NotFoundError } from "#http/errors.js"
import type { Actor } from "#security/auth.plugin.js"
import type { StockChange } from "#modules/warehouse/stock/stock.service.js"
import { lockProducts, receive, takeBackReceived } from "#modules/warehouse/stock/stock.service.js"
import { recordWarehouseOfUnits } from "#modules/warehouse/serial-items/serial-items.service.units.js"
import { pickedWarehouse } from "#modules/warehouse/warehouses/warehouses.service.js"
import { GoodsReceivedNoteStatusError, GoodsReceivedNoteStockError } from "./goods-received-notes.errors.js"
import { stockToFollow } from "./goods-received-notes.rules.js"
import type { DeliveryBody } from "./goods-received-notes.schema.js"
import {
  assertEditable,
  assertOnGoodsReceivedNote,
  getGoodsReceivedNote,
  grnSource,
  lockGoodsReceivedNote,
  refreshLines,
  saveDeliveryItems,
  type LockedNote,
} from "./goods-received-notes.service.js"

// Editing one delivery of a GRN that isn't finished (decision 9): its warehouse, date, supplier invoice, remarks and
// quantities. No approval. A delivery only entered moves no stock, so it changes freely. A delivery already in stock
// moves the difference, after checking one by one that what comes out is still there: free in that warehouse (not on
// a transfer), still available (not committed to an invoice or repair), and its serial units still in stock there.

type Tx = Prisma.TransactionClient
type Delivery = NonNullable<Awaited<ReturnType<typeof findDelivery>>>

export async function editDelivery(id: number, deliveryNo: number, body: DeliveryBody, actor: Actor) {
  await db.$transaction(async (tx) => {
    const note = await lockGoodsReceivedNote(tx, id)
    assertEditable(note)
    const delivery = await findDelivery(tx, id, deliveryNo)
    if (!delivery) throw new NotFoundError("GRN delivery", `${note.grnNumber} ${deliveryNo}`)
    if (delivery.isImported) throw new GoodsReceivedNoteStatusError(`Delivery ${deliveryNo} was recorded in the old system, so it can't be edited`)
    await assertOnGoodsReceivedNote(tx, note, body.items)
    await pickedWarehouse(tx, body.warehouseId)
    const warehouseChanged = body.warehouseId !== delivery.warehouseId
    const stockMove = stockToFollow(delivery.items, receivedItems(body), warehouseChanged)
    if (delivery.stockedAt) await assertStockCanFollow(tx, delivery, body, stockMove.takeBack, warehouseChanged)

    if (delivery.stockedAt) await moveStockToFollow(tx, note, delivery, body, stockMove, warehouseChanged, actor)
    await replaceDelivery(tx, id, delivery, body, actor)
    await refreshLines(tx, id, body.items, actor)
  })
  return getGoodsReceivedNote(id)
}

async function findDelivery(tx: Tx, goodsReceivedNoteId: number, deliveryNo: number) {
  return tx.goodsReceivedNoteDelivery.findFirst({
    where: { goodsReceivedNoteId, deliveryNo, isDeleted: false },
    select: {
      id: true,
      deliveryNo: true,
      warehouseId: true,
      isImported: true,
      stockedAt: true,
      receivedDate: true,
      items: { where: { isDeleted: false }, select: { productId: true, quantity: true } },
      serialItems: { where: { isDeleted: false }, select: { id: true, productId: true, serialNumber: true, status: true } },
    },
  })
}

/**
 * Each check in turn; the first that fails refuses the edit with a plain reason. A warehouse move puts the goods in
 * the new warehouse before taking them from the old one, so the product's available stock never dips: only a
 * decrease in the same warehouse needs it.
 */
async function assertStockCanFollow(tx: Tx, delivery: Delivery, body: DeliveryBody, takeBack: StockChange[], warehouseChanged: boolean) {
  await lockProducts(tx, [...delivery.items, ...body.items].map((item) => item.productId))
  const warehouse = await tx.warehouse.findUniqueOrThrow({ where: { id: delivery.warehouseId }, select: { name: true } })

  for (const { productId, quantity } of takeBack) {
    const product = await tx.product.findUniqueOrThrow({ where: { id: productId }, select: { sku: true, trackingType: true, stockAvailable: true } })
    const free = await freeIn(tx, productId, delivery.warehouseId)
    const units = delivery.serialItems.filter((unit) => unit.productId === productId)
    const goneUnit = units.find((unit) => unit.status !== "inStock")
    const quantityAfter = quantityOf(body.items, productId)

    if (free < quantity) {
      throw new GoodsReceivedNoteStockError(`${product.sku}: only ${free} of the ${quantity} to take back are still in ${warehouse.name}; the rest was sent or is reserved for a transfer`)
    }
    if (warehouseChanged && goneUnit) {
      throw new GoodsReceivedNoteStockError(`${product.sku}: serial ${goneUnit.serialNumber} has been sold or is no longer in stock, so this delivery can't move to another warehouse`)
    }
    if (!warehouseChanged && product.stockAvailable < quantity) {
      throw new GoodsReceivedNoteStockError(`${product.sku}: only ${product.stockAvailable} of the ${quantity} to take back are still available; the rest is committed to invoices or repairs`)
    }
    if (!warehouseChanged && units.length > quantityAfter) {
      throw new GoodsReceivedNoteStockError(`${product.sku}: ${units.length} serial numbers are recorded on this delivery, so it can't go below ${units.length}`)
    }
    if (!warehouseChanged && product.trackingType === "serial" && (await unitsWithoutSerialIn(tx, productId, delivery.warehouseId)) < quantity) {
      throw new GoodsReceivedNoteStockError(`${product.sku}: the units left without a serial number in ${warehouse.name} are fewer than the ${quantity} to take back`)
    }
  }
}

/** On hand in the warehouse, less what is reserved for a transfer out of it. */
async function freeIn(tx: Tx, productId: string, warehouseId: number) {
  const level = await tx.stockLevel.findUnique({ where: { productId_warehouseId: { productId, warehouseId } } })
  return (level?.onHand ?? 0) - (level?.reserved ?? 0)
}

/** Free units in the warehouse that have no serial number. */
async function unitsWithoutSerialIn(tx: Tx, productId: string, warehouseId: number) {
  const unitsInStock = await tx.serialItem.count({ where: { productId, warehouseId, status: "inStock", isDeleted: false } })
  return (await freeIn(tx, productId, warehouseId)) - unitsInStock
}

async function moveStockToFollow(
  tx: Tx,
  note: LockedNote,
  delivery: Delivery,
  body: DeliveryBody,
  { takeBack, putIn }: { takeBack: StockChange[]; putIn: StockChange[] },
  warehouseChanged: boolean,
  actor: Actor,
) {
  const source = grnSource(note, `GRN delivery ${delivery.deliveryNo} edited`)
  if (warehouseChanged) {
    await receive(tx, body.warehouseId, putIn, source, actor)
    await takeBackReceived(tx, delivery.warehouseId, takeBack, source, actor)
    await recordWarehouseOfUnits(tx, delivery.serialItems.map((unit) => unit.id), body.warehouseId, actor)
    return
  }
  await takeBackReceived(tx, delivery.warehouseId, takeBack, source, actor)
  await receive(tx, body.warehouseId, putIn, source, actor)
}

/** The delivery's details as sent, and its lines replaced (the old ones kept, marked deleted). */
async function replaceDelivery(tx: Tx, goodsReceivedNoteId: number, delivery: Delivery, body: DeliveryBody, actor: Actor) {
  const modified = { modifiedBy: actor.id, modifiedAt: new Date() }
  await tx.goodsReceivedNoteDelivery.update({
    where: { id: delivery.id },
    data: {
      warehouseId: body.warehouseId,
      receivedDate: body.receivedDate ?? delivery.receivedDate,
      supplierInvoiceNumber: body.supplierInvoiceNumber,
      remarks: body.remarks,
      ...modified,
    },
  })
  await tx.goodsReceivedNoteDeliveryItem.updateMany({ where: { deliveryId: delivery.id, isDeleted: false }, data: { isDeleted: true, ...modified } })
  await saveDeliveryItems(tx, goodsReceivedNoteId, delivery.id, body.items, actor)
}

function receivedItems(body: DeliveryBody): StockChange[] {
  return body.items.filter((item) => item.quantity > 0).map(({ productId, quantity }) => ({ productId, quantity }))
}

function quantityOf(items: DeliveryBody["items"], productId: string) {
  return items.find((item) => item.productId === productId)?.quantity ?? 0
}
