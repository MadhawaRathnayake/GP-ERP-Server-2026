import { Prisma, type StockTransferStatus } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { BadRequestError, NotFoundError } from "#http/errors.js"
import { paginate } from "#http/pagination.js"
import type { Actor } from "#security/auth.plugin.js"
import { isApprovalRequired, listApprovals, recordApproval } from "#modules/approvals/approvals.service.js"
import { nextDocumentNumber } from "#modules/numbers/numbers.service.js"
import { searchWords } from "#modules/quotations/quotations.schema.js"
import { lockUnits } from "#modules/serial-items/serial-items.service.js"
import {
  receiveForInvoice,
  receiveTransfer,
  reserve,
  reserveForInvoice,
  send,
  unreserve,
  unreserveForInvoice,
  type StockChange,
  type StockMovementSource,
} from "#modules/stock/stock.service.js"
import { pickedWarehouse } from "#modules/warehouses/warehouses.service.js"
import {
  StockTransferInvoiceError,
  StockTransferNotCancellableError,
  StockTransferNotEditableError,
  StockTransferNotPendingError,
  StockTransferQuantityError,
  StockTransferSerialsError,
  StockTransferStatusError,
} from "./stock-transfers.errors.js"
import type {
  BatchBody,
  CreateStockTransferBody,
  ListStockTransfersQuery,
  StockTransferItemInput,
  UpdateStockTransferBody,
} from "./stock-transfers.schema.js"

// Stock transfers (docs/plans/warehouses.md §5.4): moving stock from one warehouse to another, like a purchase order
// and its GRN. Making one reserves its lines in the source (the stock module's `reserve`), so they can't be sold or
// taken elsewhere; a shipment sends some of them (on hand and reserved down, in transit up); a receipt takes them in at
// the destination (available there again). A line may move a finalized invoice's committed stock instead
// (`invoiceId`): it stays committed to the invoice the whole way, unless the invoice is cancelled meanwhile, when the
// goods simply become available. Approval is the Admin → Approvals setting (STOCK_TRANSFERS). Nothing is lost in
// transit: once anything is sent the transfer can't be cancelled, only received.
// Locks, always in this order: the transfer, then the invoices its lines name (id order), then the products (id order,
// as invoices and GRNs lock them), then serial units.

const SCREEN = "STOCK_TRANSFERS"

// While a transfer is in one of these, its lines hold their stock: reserved until sent, in transit until received.
const holdingStatuses: StockTransferStatus[] = ["pending", "approved", "inTransit"]

const person = { select: { id: true, name: true } } as const

const summaryInclude = { creator: person } satisfies Prisma.StockTransferInclude

const batchInclude = {
  where: { isDeleted: false },
  include: {
    items: { where: { isDeleted: false }, select: { id: true, stockTransferItemId: true, quantity: true }, orderBy: { id: "asc" } },
    creator: person,
  },
} as const

const detailInclude = {
  ...summaryInclude,
  items: {
    where: { isDeleted: false },
    orderBy: { lineNo: "asc" },
    include: {
      product: { select: { sku: true, title: true, imageUrl: true, trackingType: true } },
      invoice: { select: { id: true, invoiceNumber: true } },
      serialItems: {
        where: { isDeleted: false },
        select: { serialItemId: true, serialItem: { select: { serialNumber: true } }, shipmentId: true, receiptId: true },
        orderBy: { id: "asc" },
      },
    },
  },
  shipments: { ...batchInclude, orderBy: { shipmentNo: "asc" } },
  receipts: { ...batchInclude, orderBy: { receiptNo: "asc" } },
  canceller: person,
} satisfies Prisma.StockTransferInclude

export function listStockTransfers({ q, since, status, warehouseId, ...page }: ListStockTransfersQuery) {
  const where: Prisma.StockTransferWhereInput = {
    AND: [
      ...searchWords(q).map((word) => ({ stockTransferNumber: { contains: word, mode: "insensitive" as const } })),
      since ? { OR: [{ createdAt: { gte: since } }, { status: { in: holdingStatuses } }] } : {},
      warehouseId ? { OR: [{ fromWarehouseId: warehouseId }, { toWarehouseId: warehouseId }] } : {},
    ],
    ...(status && { status }),
    isDeleted: false,
  }
  return paginate(
    page,
    (args) => db.stockTransfer.findMany({ where, include: summaryInclude, orderBy: { id: "desc" }, ...args }),
    () => db.stockTransfer.count({ where }),
  )
}

/** List rows of just these transfers, e.g. the ones a live `stockTransfer` event named. */
export function listStockTransfersByIds(ids: number[]) {
  return db.stockTransfer.findMany({ where: { id: { in: ids }, isDeleted: false }, include: summaryInclude, orderBy: { id: "desc" } })
}

export async function getStockTransfer(id: number) {
  const [transfer, approvals] = await Promise.all([
    db.stockTransfer.findUnique({ where: { id }, include: detailInclude }),
    listApprovals(SCREEN, id),
  ])
  if (!transfer || transfer.isDeleted) throw new NotFoundError("Stock transfer", String(id))
  return { ...transfer, approvals }
}

/** Saved as pending, or approved when transfers don't need approval; its lines are reserved in the source at once. */
export async function createStockTransfer({ fromWarehouseId, toWarehouseId, remarks, items }: CreateStockTransferBody, actor: Actor) {
  const { id } = await db.$transaction(async (tx) => {
    const from = await pickedWarehouse(tx, fromWarehouseId)
    await pickedWarehouse(tx, toWarehouseId)
    await lockForLines(tx, items)
    await assertLines(tx, items, from.id, null)
    const status = await savedStatus(tx)
    const transfer = await tx.stockTransfer.create({
      data: {
        stockTransferNumber: await nextDocumentNumber(tx, "ST", actor.branchId),
        fromWarehouseId,
        toWarehouseId,
        remarks,
        status,
        branchId: actor.branchId,
        createdBy: actor.id,
      },
    })
    await tx.stockTransferItem.createMany({ data: items.map((item, index) => ({ ...item, lineNo: index + 1, stockTransferId: transfer.id, createdBy: actor.id })) })
    await reserveLines(tx, from.id, items, sourceOf(transfer, "Stock transfer made"), actor)
    if (status === "approved") await approveOnSave(tx, transfer.id, actor)
    return transfer
  })
  return getStockTransfer(id)
}

/**
 * Pending and rejected only. `items` replaces every line. The reservation follows: a pending transfer reserves or gives
 * back the difference; a rejected one held nothing, so it reserves its lines again (refused if the stock has gone).
 * Every save sets the status again as on create, so editing a rejected transfer submits it again.
 */
export async function updateStockTransfer(id: number, { items, ...data }: UpdateStockTransferBody, actor: Actor) {
  await db.$transaction(async (tx) => {
    const before = await lockTransfer(tx, id)
    if (before.status !== "pending" && before.status !== "rejected") throw new StockTransferNotEditableError(before.stockTransferNumber, before.status)
    const fromWarehouseId = data.fromWarehouseId ?? before.fromWarehouseId
    const toWarehouseId = data.toWarehouseId ?? before.toWarehouseId
    if (fromWarehouseId === toWarehouseId) throw new BadRequestError("Pick two different warehouses")
    await pickedWarehouse(tx, fromWarehouseId)
    await pickedWarehouse(tx, toWarehouseId)

    const held = before.status === "pending" ? before.items : []
    const lines = items ?? before.items.map(({ productId, quantity, invoiceId }) => ({ productId, quantity, invoiceId }))
    await lockForLines(tx, [...held, ...lines])
    await assertLines(tx, lines, fromWarehouseId, id)

    const modified = { modifiedBy: actor.id, modifiedAt: new Date() }
    if (items) {
      await tx.stockTransferItem.updateMany({ where: { stockTransferId: id, isDeleted: false }, data: { isDeleted: true, ...modified } })
      await tx.stockTransferItem.createMany({ data: items.map((item, index) => ({ ...item, lineNo: index + 1, stockTransferId: id, createdBy: actor.id })) })
    }
    const status = await savedStatus(tx)
    await tx.stockTransfer.update({ where: { id }, data: { ...data, status, ...modified } })

    // Give back first, then reserve, so stock freed by a smaller line can go to a bigger one.
    const source = sourceOf(before, before.status === "rejected" ? "Stock transfer resubmitted" : "Stock transfer edited")
    if (fromWarehouseId === before.fromWarehouseId) {
      const { less, more } = difference(held, lines)
      await releaseLines(tx, fromWarehouseId, less, source, actor)
      await reserveLines(tx, fromWarehouseId, more, source, actor)
    } else {
      await releaseLines(tx, before.fromWarehouseId, held, source, actor)
      await reserveLines(tx, fromWarehouseId, lines, source, actor)
    }
    if (status === "approved") await approveOnSave(tx, id, actor)
  })
  return getStockTransfer(id)
}

/** Approves a pending transfer (no stock moves: it was reserved when made). */
export async function approveStockTransfer(id: number, actor: Actor) {
  await db.$transaction(async (tx) => {
    const transfer = await lockTransfer(tx, id)
    if (transfer.status !== "pending") throw new StockTransferNotPendingError(transfer.stockTransferNumber, transfer.status)
    await tx.stockTransfer.update({ where: { id }, data: { status: "approved", modifiedBy: actor.id, modifiedAt: new Date() } })
    await recordApproval(tx, { screen: SCREEN, documentId: id, decision: "approved" }, actor)
  })
  return getStockTransfer(id)
}

/** Rejects a pending transfer, with a reason, and gives its reservation back. It can be edited and resubmitted. */
export async function rejectStockTransfer(id: number, reason: string, actor: Actor) {
  await db.$transaction(async (tx) => {
    const transfer = await lockTransfer(tx, id)
    if (transfer.status !== "pending") throw new StockTransferNotPendingError(transfer.stockTransferNumber, transfer.status)
    await lockForLines(tx, transfer.items)
    await releaseLines(tx, transfer.fromWarehouseId, transfer.items, sourceOf(transfer, `Stock transfer rejected: ${reason}`), actor)
    await tx.stockTransfer.update({ where: { id }, data: { status: "rejected", modifiedBy: actor.id, modifiedAt: new Date() } })
    await recordApproval(tx, { screen: SCREEN, documentId: id, decision: "rejected", reason }, actor)
  })
  return getStockTransfer(id)
}

/** Cancels a transfer nothing has been sent of, with a reason; a pending or approved one gives its reservation back. */
export async function cancelStockTransfer(id: number, reason: string, actor: Actor) {
  await db.$transaction(async (tx) => {
    const transfer = await lockTransfer(tx, id)
    if (!["pending", "approved", "rejected"].includes(transfer.status)) {
      throw new StockTransferNotCancellableError(transfer.stockTransferNumber, transfer.status)
    }
    if (transfer.status !== "rejected") {
      await lockForLines(tx, transfer.items)
      await releaseLines(tx, transfer.fromWarehouseId, transfer.items, sourceOf(transfer, `Stock transfer cancelled: ${reason}`), actor)
    }
    const now = new Date()
    await tx.stockTransfer.update({
      where: { id },
      data: { status: "cancelled", cancelReason: reason, cancelledBy: actor.id, cancelledAt: now, modifiedBy: actor.id, modifiedAt: now },
    })
  })
  return getStockTransfer(id)
}

/**
 * Sends a shipment: per line, up to what is still to send. Its goods leave the source (on hand and reserved down) and
 * are in transit. Serial units are scanned: in stock in the source and not on a draft invoice, or, on a line that moves
 * an invoice's stock, that invoice's units.
 */
export async function sendShipment(id: number, { remarks, items }: BatchBody, actor: Actor) {
  await db.$transaction(async (tx) => {
    const transfer = await lockTransfer(tx, id)
    if (transfer.status !== "approved" && transfer.status !== "inTransit") {
      throw new StockTransferStatusError(`${transfer.stockTransferNumber} is ${transfer.status}: only an approved transfer can be sent`)
    }
    const lines = pickLines(transfer, items)
    const forInvoice = await linesForInvoice(tx, lines.map(({ line }) => line))
    await lockProducts(tx, lines.map(({ line }) => line.productId))

    const shipment = await tx.stockTransferShipment.create({
      data: { stockTransferId: id, shipmentNo: (await tx.stockTransferShipment.count({ where: { stockTransferId: id } })) + 1, remarks, createdBy: actor.id },
    })
    const remarksText = `Sent on ${transfer.stockTransferNumber} (shipment ${shipment.shipmentNo})`
    for (const { line, item } of lines) {
      const left = line.quantity - line.sentQuantity
      if (item.quantity > left) {
        throw new StockTransferQuantityError(`${line.product.sku}: ${item.quantity} to send, but only ${left} left on line ${line.lineNo}`)
      }
      const unitIds = await unitsToSend(tx, transfer.fromWarehouseId, line, forInvoice.has(line.id), item)
      if (unitIds.length > 0) {
        await tx.stockTransferSerialItem.createMany({
          data: unitIds.map((serialItemId) => ({ stockTransferItemId: line.id, serialItemId, shipmentId: shipment.id, createdBy: actor.id })),
        })
        await moveUnits(tx, unitIds, { warehouseId: null, toStatus: "inTransit", clearInvoice: false, stockTransferId: id, remarks: remarksText }, actor)
      }
      await tx.stockTransferItem.update({ where: { id: line.id }, data: { sentQuantity: { increment: item.quantity }, modifiedBy: actor.id, modifiedAt: new Date() } })
    }
    await tx.stockTransferShipmentItem.createMany({
      data: lines.map(({ line, item }) => ({ shipmentId: shipment.id, stockTransferItemId: line.id, quantity: item.quantity, createdBy: actor.id })),
    })
    await send(tx, transfer.fromWarehouseId, byProduct(lines.map(({ line, item }) => ({ productId: line.productId, quantity: item.quantity }))), sourceOf(transfer, remarksText), actor)
    await tx.stockTransfer.update({ where: { id }, data: { status: "inTransit", modifiedBy: actor.id, modifiedAt: new Date() } })
  })
  return getStockTransfer(id)
}

/**
 * Receives goods at the destination: per line, up to what is in transit (any shipment). They are on hand there and
 * available, or committed again to the invoice whose stock the line moves (if it is still finalized). Serial units are
 * scanned again: only this line's units in transit are taken. Completed once every line is fully sent and received.
 */
export async function receiveGoods(id: number, { remarks, items }: BatchBody, actor: Actor) {
  await db.$transaction(async (tx) => {
    const transfer = await lockTransfer(tx, id)
    if (transfer.status !== "inTransit") {
      throw new StockTransferStatusError(`${transfer.stockTransferNumber} is ${transfer.status}: there is nothing in transit to receive`)
    }
    const lines = pickLines(transfer, items)
    const forInvoice = await linesForInvoice(tx, lines.map(({ line }) => line))
    await lockProducts(tx, lines.map(({ line }) => line.productId))

    const receipt = await tx.stockTransferReceipt.create({
      data: { stockTransferId: id, receiptNo: (await tx.stockTransferReceipt.count({ where: { stockTransferId: id } })) + 1, remarks, createdBy: actor.id },
    })
    const remarksText = `Received on ${transfer.stockTransferNumber} (receipt ${receipt.receiptNo})`
    for (const { line, item } of lines) {
      const inTransit = line.sentQuantity - line.receivedQuantity
      if (item.quantity > inTransit) {
        throw new StockTransferQuantityError(`${line.product.sku}: ${item.quantity} received, but only ${inTransit} in transit on line ${line.lineNo}`)
      }
      const unitIds = await unitsToReceive(tx, line, item)
      if (unitIds.length > 0) {
        await tx.stockTransferSerialItem.updateMany({
          where: { stockTransferItemId: line.id, serialItemId: { in: unitIds } },
          data: { receiptId: receipt.id, modifiedBy: actor.id, modifiedAt: new Date() },
        })
        const committed = forInvoice.has(line.id)
        await moveUnits(
          tx,
          unitIds,
          { warehouseId: transfer.toWarehouseId, toStatus: committed ? "sold" : "inStock", clearInvoice: !committed, stockTransferId: id, remarks: remarksText },
          actor,
        )
      }
      await tx.stockTransferItem.update({
        where: { id: line.id },
        data: { receivedQuantity: { increment: item.quantity }, modifiedBy: actor.id, modifiedAt: new Date() },
      })
    }
    await tx.stockTransferReceiptItem.createMany({
      data: lines.map(({ line, item }) => ({ receiptId: receipt.id, stockTransferItemId: line.id, quantity: item.quantity, createdBy: actor.id })),
    })
    const moved = lines.map(({ line, item }) => ({ productId: line.productId, quantity: item.quantity, committed: forInvoice.has(line.id) }))
    const source = sourceOf(transfer, remarksText)
    await receiveTransfer(tx, transfer.toWarehouseId, byProduct(moved.filter((change) => !change.committed)), source, actor)
    await receiveForInvoice(tx, transfer.toWarehouseId, byProduct(moved.filter((change) => change.committed)), source, actor)

    const open = await tx.stockTransferItem.count({
      where: { stockTransferId: id, isDeleted: false, receivedQuantity: { lt: tx.stockTransferItem.fields.quantity } },
    })
    if (open === 0) await tx.stockTransfer.update({ where: { id }, data: { status: "completed", modifiedBy: actor.id, modifiedAt: new Date() } })
  })
  return getStockTransfer(id)
}

// ─── For the invoice and delivery note modules ───

/**
 * How much of an invoice's committed stock is on transfers (reserved until sent, in transit until received), per
 * product. Cancelling the invoice releases only the rest; its delivery note can't be issued while any is.
 */
export async function invoiceStockOnTransfers(tx: Prisma.TransactionClient, invoiceId: number) {
  const lines = await tx.stockTransferItem.findMany({
    where: { invoiceId, isDeleted: false, stockTransfer: { status: { in: holdingStatuses } } },
    select: { productId: true, quantity: true, receivedQuantity: true, stockTransfer: { select: { stockTransferNumber: true } } },
  })
  return lines
    .map((line) => ({ productId: line.productId, quantity: line.quantity - line.receivedQuantity, stockTransferNumber: line.stockTransfer.stockTransferNumber }))
    .filter((line) => line.quantity > 0)
}

// ─── Helpers ───

type Tx = Prisma.TransactionClient
type Line = Pick<StockTransferItemInput, "productId" | "quantity" | "invoiceId">

/** Locks the transfer row and returns it with its lines. */
async function lockTransfer(tx: Tx, id: number) {
  await tx.$executeRaw`SELECT 1 FROM "StockTransfer" WHERE id = ${id} FOR UPDATE`
  const transfer = await tx.stockTransfer.findUnique({
    where: { id },
    include: {
      items: {
        where: { isDeleted: false },
        orderBy: { lineNo: "asc" },
        include: { product: { select: { sku: true, trackingType: true } } },
      },
    },
  })
  if (!transfer || transfer.isDeleted) throw new NotFoundError("Stock transfer", String(id))
  return transfer
}

type LockedTransfer = Awaited<ReturnType<typeof lockTransfer>>

/** Locks the invoices the lines name, then their products (both in id order). */
async function lockForLines(tx: Tx, lines: readonly Line[]) {
  const invoiceIds = [...new Set(lines.flatMap((line) => (line.invoiceId === null ? [] : [line.invoiceId])))].toSorted((a, b) => a - b)
  if (invoiceIds.length > 0) await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ANY(${invoiceIds}::int[]) ORDER BY id FOR UPDATE`
  await lockProducts(tx, lines.map((line) => line.productId))
}

async function lockProducts(tx: Tx, productIds: readonly string[]) {
  const ids = [...new Set(productIds)]
  if (ids.length > 0) await tx.$queryRaw`SELECT id FROM "Product" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`
}

/**
 * Checks the lines of a transfer from `fromWarehouseId` (`transferId`: the one being edited, null on create): every
 * product exists and isn't deleted, and a line that names an invoice moves at most what that invoice has committed of
 * the product and isn't on another transfer, with its units (serial products) in the source. Available and free stock
 * are checked by the stock module as it reserves.
 */
async function assertLines(tx: Tx, lines: readonly Line[], fromWarehouseId: number, transferId: number | null) {
  const products = await tx.product.findMany({
    where: { id: { in: [...new Set(lines.map((line) => line.productId))] } },
    select: { id: true, sku: true, isDeleted: true, trackingType: true },
  })
  for (const line of lines) {
    const product = products.find((row) => row.id === line.productId)
    if (!product || product.isDeleted) throw new BadRequestError(`Product ${line.productId} doesn't exist or is deleted`)
  }

  for (const line of lines) {
    if (line.invoiceId === null) continue
    const sku = products.find((row) => row.id === line.productId)!.sku
    const invoice = await tx.invoice.findUnique({
      where: { id: line.invoiceId },
      select: {
        invoiceNumber: true,
        status: true,
        deliveryNote: { select: { status: true } },
        items: { where: { productId: line.productId, isDeleted: false }, select: { quantity: true } },
      },
    })
    if (!invoice) throw new StockTransferInvoiceError(`Invoice ${line.invoiceId} doesn't exist`)
    const number = invoice.invoiceNumber ?? `Invoice ${line.invoiceId}`
    if (invoice.status !== "finalized") throw new StockTransferInvoiceError(`${number} isn't finalized, so it has no committed stock to move`)
    if (invoice.deliveryNote?.status !== "draft") throw new StockTransferInvoiceError(`${number}'s delivery note is already issued or cancelled`)
    const sold = invoice.items.reduce((total, item) => total + item.quantity, 0)
    if (sold === 0) throw new StockTransferInvoiceError(`${sku} isn't on ${number}`)
    const elsewhere = await tx.stockTransferItem.findMany({
      where: {
        invoiceId: line.invoiceId,
        productId: line.productId,
        isDeleted: false,
        stockTransfer: { status: { in: holdingStatuses }, ...(transferId !== null && { id: { not: transferId } }) },
      },
      select: { quantity: true, receivedQuantity: true },
    })
    const movable = sold - elsewhere.reduce((total, other) => total + other.quantity - other.receivedQuantity, 0)
    if (line.quantity > movable) {
      throw new StockTransferQuantityError(`${number} has ${movable} of ${sku} that can be moved (${sold} sold, the rest on other transfers)`)
    }
    if (products.find((row) => row.id === line.productId)!.trackingType === "serial") {
      const units = await tx.serialItem.count({ where: { invoiceId: line.invoiceId, productId: line.productId, status: "sold", warehouseId: fromWarehouseId } })
      if (units < line.quantity) {
        throw new StockTransferQuantityError(`${number} has ${units} units of ${sku} in the warehouse the transfer leaves from, not ${line.quantity}`)
      }
    }
  }
}

/** The lines of a transfer that move an invoice's committed stock and whose invoice is still finalized. */
async function linesForInvoice(tx: Tx, lines: readonly { id: number; invoiceId: number | null }[]) {
  const invoiceIds = [...new Set(lines.flatMap((line) => (line.invoiceId === null ? [] : [line.invoiceId])))].toSorted((a, b) => a - b)
  if (invoiceIds.length === 0) return new Set<number>()
  await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ANY(${invoiceIds}::int[]) ORDER BY id FOR UPDATE`
  const finalized = await tx.invoice.findMany({ where: { id: { in: invoiceIds }, status: "finalized" }, select: { id: true } })
  const ids = new Set(finalized.map((invoice) => invoice.id))
  return new Set(lines.filter((line) => line.invoiceId !== null && ids.has(line.invoiceId)).map((line) => line.id))
}

/** Reserves lines in the source: plain lines from available stock, invoice lines from the invoice's commitment. */
async function reserveLines(tx: Tx, warehouseId: number, lines: readonly Line[], source: StockMovementSource, actor: Actor) {
  await reserve(tx, warehouseId, byProduct(lines.filter((line) => line.invoiceId === null)), source, actor)
  await reserveForInvoice(tx, warehouseId, byProduct(lines.filter((line) => line.invoiceId !== null)), source, actor)
}

/**
 * Gives a reservation back: available again, or committed again to an invoice that is still finalized (one cancelled
 * meanwhile has nothing committed left, so its goods become available).
 */
async function releaseLines(tx: Tx, warehouseId: number, lines: readonly Line[], source: StockMovementSource, actor: Actor) {
  const invoiceIds = [...new Set(lines.flatMap((line) => (line.invoiceId === null ? [] : [line.invoiceId])))]
  const finalized = new Set(
    (await tx.invoice.findMany({ where: { id: { in: invoiceIds }, status: "finalized" }, select: { id: true } })).map((invoice) => invoice.id),
  )
  const committed = (line: Line) => line.invoiceId !== null && finalized.has(line.invoiceId)
  await unreserve(tx, warehouseId, byProduct(lines.filter((line) => !committed(line))), source, actor)
  await unreserveForInvoice(tx, warehouseId, byProduct(lines.filter(committed)), source, actor)
}

/** What a pending transfer must give back (`less`) and reserve (`more`) to go from `held` to `wanted`, per product and invoice. */
function difference(held: readonly Line[], wanted: readonly Line[]) {
  const key = (line: Line) => `${line.productId}|${line.invoiceId ?? ""}`
  const totals = new Map<string, Line>()
  for (const line of held) totals.set(key(line), { ...line, quantity: (totals.get(key(line))?.quantity ?? 0) - line.quantity })
  for (const line of wanted) totals.set(key(line), { ...line, quantity: (totals.get(key(line))?.quantity ?? 0) + line.quantity })
  const changes = [...totals.values()]
  return {
    less: changes.filter((line) => line.quantity < 0).map((line) => ({ ...line, quantity: -line.quantity })),
    more: changes.filter((line) => line.quantity > 0),
  }
}

/** One change per product, quantities added up (the stock module takes each product once per movement). */
function byProduct(lines: readonly { productId: string; quantity: number }[]): StockChange[] {
  const totals = new Map<string, number>()
  for (const { productId, quantity } of lines) totals.set(productId, (totals.get(productId) ?? 0) + quantity)
  return [...totals].map(([productId, quantity]) => ({ productId, quantity }))
}

/** Each sent or received line with the transfer's line it names (400 for a line of another transfer). */
function pickLines(transfer: LockedTransfer, items: BatchBody["items"]) {
  return items.map((item) => {
    const line = transfer.items.find((row) => row.id === item.stockTransferItemId)
    if (!line) throw new BadRequestError(`Line ${item.stockTransferItemId} isn't on ${transfer.stockTransferNumber}`)
    return { line, item }
  })
}

type PickedLine = LockedTransfer["items"][number]

/** A serial line's units, found by their serials (or an accessory's), as many as the quantity; none for a quantity line. */
async function unitsByCodes(tx: Tx, line: PickedLine, item: BatchBody["items"][number]) {
  if (line.product.trackingType === "quantity") {
    if (item.serialNumbers.length > 0) throw new StockTransferSerialsError(`${line.product.sku} isn't tracked by serial number`)
    return []
  }
  if (item.serialNumbers.length !== item.quantity) {
    throw new StockTransferSerialsError(`${line.product.sku}: scan one serial per unit (${item.quantity} units, ${item.serialNumbers.length} serials)`)
  }
  const keys = item.serialNumbers.map((code) => code.toUpperCase())
  const rows = await tx.$queryRaw<{ id: number; key: string }[]>`
    SELECT s.id, upper(s."serialNumber") AS key FROM "SerialItem" s
    WHERE NOT s."isDeleted" AND upper(s."serialNumber") = ANY(${keys}::text[])
    UNION
    SELECT a."serialItemId" AS id, upper(a."serialNumber") AS key FROM "SerialItemAccessory" a
    WHERE NOT a."isDeleted" AND upper(a."serialNumber") = ANY(${keys}::text[])`
  const unknown = item.serialNumbers.filter((code) => !rows.some((row) => row.key === code.toUpperCase()))
  if (unknown.length > 0) throw new StockTransferSerialsError(`Not found: ${unknown.join(", ")}`, unknown)
  const ids = [...new Set(rows.map((row) => row.id))]
  if (ids.length !== item.quantity) throw new StockTransferSerialsError(`${line.product.sku}: a unit is scanned twice`)
  return ids
}

/** The units a shipment sends on a line, locked and checked. */
async function unitsToSend(tx: Tx, fromWarehouseId: number, line: PickedLine, forInvoice: boolean, item: BatchBody["items"][number]) {
  const ids = await unitsByCodes(tx, line, item)
  if (ids.length === 0) return []
  if (!forInvoice) return (await lockUnits(tx, line.productId, ids, fromWarehouseId)).map((unit) => unit.id)
  // A line that moves an invoice's stock sends that invoice's units, sold and still in the source.
  const sorted = ids.toSorted((a, b) => a - b)
  await tx.$queryRaw`SELECT id FROM "SerialItem" WHERE id = ANY(${sorted}::int[]) ORDER BY id FOR UPDATE`
  const units = await tx.serialItem.findMany({ where: { id: { in: ids } }, select: { id: true, serialNumber: true, productId: true, status: true, invoiceId: true, warehouseId: true } })
  const wrong = units.filter(
    (unit) => unit.productId !== line.productId || unit.status !== "sold" || unit.invoiceId !== line.invoiceId || unit.warehouseId !== fromWarehouseId,
  )
  if (wrong.length > 0) {
    throw new StockTransferSerialsError(`Not ${line.product.sku} sold on this line's invoice and in the warehouse it leaves from: ${wrong.map((unit) => unit.serialNumber).join(", ")}`, wrong.map((unit) => unit.serialNumber))
  }
  return sorted
}

/** The units a receipt takes in on a line: only that line's units still in transit. */
async function unitsToReceive(tx: Tx, line: PickedLine, item: BatchBody["items"][number]) {
  const ids = await unitsByCodes(tx, line, item)
  if (ids.length === 0) return []
  const sorted = ids.toSorted((a, b) => a - b)
  await tx.$queryRaw`SELECT id FROM "SerialItem" WHERE id = ANY(${sorted}::int[]) ORDER BY id FOR UPDATE`
  const travelling = await tx.stockTransferSerialItem.findMany({
    where: { stockTransferItemId: line.id, serialItemId: { in: ids }, receiptId: null, isDeleted: false, serialItem: { status: "inTransit" } },
    select: { serialItemId: true },
  })
  const notHere = ids.filter((id) => !travelling.some((row) => row.serialItemId === id))
  if (notHere.length > 0) {
    const units = await tx.serialItem.findMany({ where: { id: { in: notHere } }, select: { serialNumber: true } })
    const serials = units.map((unit) => unit.serialNumber)
    throw new StockTransferSerialsError(`Not in transit on this line: ${serials.join(", ")}`, serials)
  }
  return sorted
}

/** Moves units to a status and warehouse, each with a movement linked to the transfer. */
async function moveUnits(
  tx: Tx,
  ids: readonly number[],
  move: { warehouseId: number | null; toStatus: "inTransit" | "inStock" | "sold"; clearInvoice: boolean; stockTransferId: number; remarks: string },
  actor: Actor,
) {
  const units = await tx.serialItem.findMany({ where: { id: { in: [...ids] } }, select: { id: true, status: true } })
  const now = new Date()
  await tx.serialItem.updateMany({
    where: { id: { in: [...ids] } },
    data: { status: move.toStatus, warehouseId: move.warehouseId, ...(move.clearInvoice && { invoiceId: null }), modifiedBy: actor.id, modifiedAt: now },
  })
  await tx.serialItemMovement.createMany({
    data: units.map((unit) => ({
      serialItemId: unit.id,
      fromStatus: unit.status,
      toStatus: move.toStatus,
      stockTransferId: move.stockTransferId,
      remarks: move.remarks,
      createdBy: actor.id,
    })),
  })
}

function sourceOf(transfer: { id: number; stockTransferNumber: string }, remarks: string): StockMovementSource {
  return { stockTransferId: transfer.id, reference: transfer.stockTransferNumber, remarks }
}

/** pending, or approved when stock transfers don't need approval now. */
async function savedStatus(tx: Tx): Promise<StockTransferStatus> {
  return (await isApprovalRequired(SCREEN, tx)) ? "pending" : "approved"
}

function approveOnSave(tx: Tx, id: number, actor: Actor) {
  return recordApproval(tx, { screen: SCREEN, documentId: id, decision: "approved", isAutomatic: true }, actor)
}
