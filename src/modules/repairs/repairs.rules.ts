import type { Prisma, RepairStatus } from "#generated/prisma/client.js"
import type { StockChange } from "#modules/stock/stock.service.js"

// The rules of a repair (docs/plans/after-sales.md §3.1, D19–D21), each in one place so the technical team's review
// (step 16) can change it cheaply. Cancelling and reopening the whole job are the RRN's (repair-received-notes.rules.ts).

/** What each action needs the repair's status to be. */
export const STATUSES_FOR = {
  edit: ["inProgress"],
  scan: ["inProgress"],
  complete: ["inProgress"],
  reopen: ["completed"],
} as const satisfies Record<string, readonly RepairStatus[]>

export type RepairAction = keyof typeof STATUSES_FOR

/** Whether `action` is allowed on a repair in `status`. */
export const allows = (action: RepairAction, status: RepairStatus) => (STATUSES_FOR[action] as readonly RepairStatus[]).includes(status)

/** Still being worked on or waiting for its invoice: in a list's window however old (issued isn't). */
export const OPEN_STATUSES: RepairStatus[] = ["inProgress", "completed"]

/** A status in plain words, for messages. */
export const STATUS_WORDS: Record<RepairStatus, string> = {
  inProgress: "in progress",
  completed: "completed",
  issued: "issued",
  cancelled: "cancelled",
}

/**
 * Whether saving `charge` makes a non-GP repair free: a guard (REPAIRS.NO_CHARGE, D27). Leaving a charge that is
 * already 0 as it is isn't making it free.
 */
export const makesFree = (isNonGp: boolean, current: Prisma.Decimal | null, charge: Prisma.Decimal | null | undefined) =>
  isNonGp && !!charge?.isZero() && !current?.isZero()

/** A spare part line: a product, from a warehouse, how many. */
export interface PartLine {
  productId: string
  warehouseId: number
  quantity: number
}

/**
 * What saving new parts does to stock (D19): a product added or increased holds the difference (committed), one taken
 * off or decreased gives the difference back (released). Changing only the warehouse holds nothing more: held stock
 * isn't tied to a warehouse until the repair is completed.
 */
export function partChanges(before: readonly PartLine[], after: readonly PartLine[]) {
  const quantity = (lines: readonly PartLine[], productId: string) => lines.find((line) => line.productId === productId)?.quantity ?? 0
  const products = [...new Set([...before, ...after].map((line) => line.productId))]
  const hold: StockChange[] = []
  const release: StockChange[] = []
  for (const productId of products) {
    const change = quantity(after, productId) - quantity(before, productId)
    if (change > 0) hold.push({ productId, quantity: change })
    if (change < 0) release.push({ productId, quantity: -change })
  }
  return { hold, release }
}

/**
 * The products whose scanned units no longer fit the parts and are taken off (scanned again): the part is gone, now
 * comes from another warehouse than its units are in, or has fewer units than are scanned.
 */
export function picksToRelease(after: readonly PartLine[], picks: readonly { productId: string; warehouseId: number | null }[]) {
  const products = [...new Set(picks.map((pick) => pick.productId))]
  return products.filter((productId) => {
    const line = after.find((part) => part.productId === productId)
    const own = picks.filter((pick) => pick.productId === productId)
    return !line || own.length > line.quantity || own.some((pick) => pick.warehouseId !== line.warehouseId)
  })
}

/** The serial-tracked parts that don't have a unit scanned for every one (Complete needs them all, D21). */
export function missingSerials(
  parts: readonly { productId: string; quantity: number; product: { sku: string; trackingType: string } }[],
  picks: readonly { productId: string }[],
) {
  return parts
    .filter((part) => part.product.trackingType === "serial")
    .map((part) => ({ sku: part.product.sku, quantity: part.quantity, scanned: picks.filter((pick) => pick.productId === part.productId).length }))
    .filter((part) => part.scanned !== part.quantity)
}
