import { Prisma } from "#generated/prisma/client.js"
import { BadRequestError } from "./errors.js"

// A double-clicked or retried Create must make one document, not two, and a double-saved warehouse batch (GRN delivery,
// transfer shipment or receipt) must be recorded once. The client sends one random UUID per open form as the
// `Idempotency-Key` header; the row it makes keeps it in its unique `requestKey` column. Without the header the action
// works as before.

/** The tables whose rows are made by a request that takes an `Idempotency-Key`. */
export type KeyedTable =
  | "Quotation"
  | "Invoice"
  | "InternalRequisition"
  | "PurchaseOrder"
  | "GoodsReceivedNote"
  | "StockTransfer"
  | "RepairReceivedNote"
  | "Repair"
  | "Troubleshoot"
  | "GoodsReceivedNoteDelivery"
  | "StockTransferShipment"
  | "StockTransferReceipt"

/** Advisory lock namespace (pg_advisory_xact_lock's first key) for request keys; serial numbers use 1. */
const REQUEST_KEY_LOCK = 2

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The request's `Idempotency-Key`, or undefined when it sent none. 400 when it isn't a UUID. */
export function readRequestKey(headers: Record<string, string | string[] | undefined>) {
  const key = headers["idempotency-key"]
  if (key === undefined) return undefined
  if (typeof key !== "string" || !UUID.test(key)) throw new BadRequestError("The Idempotency-Key header must be a UUID")
  return key.toLowerCase()
}

/**
 * The id of the document this key already made, or null. Call it first in the create's transaction, before any number,
 * lock or stock move. The lock makes a second request with the same key wait until the first commits, then find its
 * document, instead of failing on the first one's locks or checks (e.g. "this quotation already has an invoice").
 */
export async function documentMadeWith(tx: Prisma.TransactionClient, table: KeyedTable, key: string | undefined) {
  if (key === undefined) return null
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${REQUEST_KEY_LOCK}::int, hashtext(${key}))`
  const [row] = await tx.$queryRaw<{ id: number }[]>`
    SELECT id FROM ${Prisma.raw(`"${table}"`)} WHERE "requestKey" = ${key}`
  return row?.id ?? null
}
