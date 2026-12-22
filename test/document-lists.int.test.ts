import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { App } from "#app.js"
import { db } from "#core/db.js"
import { cleanupTestUsers, mainBranchId, signIn, startApp, type TestUser } from "#test/helpers.js"

// The six document lists' `since` (a list's usual window: created on or after a day, plus older ones still open) and
// `q` (search every record), and the two overviews' `branch`. Reads ERP-DB's real documents and changes none; only the
// test user is written.

let app: App
let viewer: TestUser

// 90 days ago, as the client asks for "the last 3 months".
const since = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10)
const sinceDate = new Date(`${since}T00:00:00.000Z`)
const recent = { createdAt: { gte: sinceDate }, isDeleted: false }
const older = { createdAt: { lt: sinceDate }, isDeleted: false }

beforeAll(async () => {
  app = await startApp()
  viewer = await signIn(app, [
    "QUOTATIONS.VIEW",
    "INVOICES.VIEW",
    "DELIVERY_NOTES.VIEW",
    "INTERNAL_REQUISITIONS.VIEW",
    "PURCHASE_ORDERS.VIEW",
    "GOODS_RECEIVED_NOTES.VIEW",
    "SALES_OVERVIEW.VIEW",
    "PURCHASE_OVERVIEW.VIEW",
  ])
})

afterAll(async () => {
  await cleanupTestUsers()
  await app.close()
})

interface Row {
  id: number
  createdAt: string
}

async function list(path: string, params: Record<string, string>) {
  const res = await app.inject({ url: `/api/v1/${path}`, query: { limit: "100", ...params }, headers: { cookie: viewer.cookie } })
  expect(res.statusCode).toBe(200)
  return res.json() as { data: Row[]; total: number }
}

// Every row of the window, page by page.
async function windowRows(path: string) {
  const first = await list(path, { since })
  const rest = await Promise.all(
    Array.from({ length: Math.ceil(first.total / 100) - 1 }, (_, index) => list(path, { since, page: String(index + 2) })),
  )
  return { total: first.total, rows: [first, ...rest].flatMap((page) => page.data) }
}

interface Case<T extends Row> {
  path: string
  // How many the window must hold: every recent one plus the older open ones, counted straight from the database.
  expected: () => Promise<number>
  isOpen: (row: T) => boolean
  // Text that finds the row: its number, and its customer's or supplier's name.
  numberOf: (row: T) => string
  nameOf: (row: T) => string
}

function checks<T extends Row>({ path, expected, isOpen, numberOf, nameOf }: Case<T>) {
  it("holds the recent ones and every older one still open, nothing else", async () => {
    const { total, rows } = await windowRows(path)
    expect(total).toBe(await expected())
    expect(rows).toHaveLength(total)
    expect(new Set(rows.map((row) => row.id)).size).toBe(total)
    for (const row of rows as T[]) if (new Date(row.createdAt) < sinceDate) expect(isOpen(row)).toBe(true)
  })

  it("finds a document by its number and by name, and finds nothing for unknown text", async () => {
    const { data } = await list(path, {})
    if (data.length === 0) return
    const row = data[0] as T
    expect((await list(path, { q: numberOf(row) })).data.map((found) => found.id)).toContain(row.id)
    expect((await list(path, { q: nameOf(row).toUpperCase() })).total).toBeGreaterThan(0)
    expect((await list(path, { q: "zz-no-such-document-zz" })).total).toBe(0)
  })

  it("needs a word of 3 characters; only a search may ask for more than 100 rows, and never more than 1,000", async () => {
    const status = async (query: Record<string, string>) =>
      (await app.inject({ url: `/api/v1/${path}`, query, headers: { cookie: viewer.cookie } })).statusCode
    expect(await status({ q: "ab" })).toBe(400)
    expect(await status({ q: "ab cd" })).toBe(400)
    expect(await status({ limit: "101" })).toBe(400)
    expect(await status({ q: "zz-no-such-document-zz", limit: "1000" })).toBe(200)
    expect(await status({ q: "zz-no-such-document-zz", limit: "1001" })).toBe(400)
  })

  it("matches every word, in any order, and leaves out words under 3 characters", async () => {
    const { data } = await list(path, {})
    if (data.length === 0) return
    const row = data[0] as T
    const words = `${nameOf(row).split(/\s+/).find((word) => word.length >= 3) ?? numberOf(row)} ${numberOf(row)}`
    const both = await list(path, { q: words })
    expect(both.data.map((found) => found.id)).toContain(row.id)
    expect(both.total).toBeLessThanOrEqual((await list(path, { q: numberOf(row) })).total)
    // Reversed, with a short word: the same matches.
    const reversed = await list(path, { q: `${words.split(" ").reverse().join(" ")} xy` })
    expect(reversed.total).toBe(both.total)
    expect((await list(path, { q: `${numberOf(row)} zz-no-such-word-zz` })).total).toBe(0)
  })

  it("searches inside the window when both are given", async () => {
    const { data } = await list(path, { since })
    if (data.length === 0) return
    const row = data[0] as T
    const found = await list(path, { since, q: numberOf(row) })
    expect(found.data.map((match) => match.id)).toContain(row.id)
    expect(found.total).toBeLessThanOrEqual((await list(path, { since })).total)
  })
}

type Party = { code: string; name: string }

describe("quotations list", () =>
  checks<Row & { quotationNumber: string; status: string; customer: Party }>({
    path: "quotations",
    expected: async () =>
      (await db.quotation.count({ where: recent })) +
      (await db.quotation.count({ where: { ...older, status: { in: ["active", "expired", "creditConfirmed", "paymentConfirmed"] } } })),
    isOpen: (row) => ["active", "expired", "creditConfirmed", "paymentConfirmed"].includes(row.status),
    numberOf: (row) => row.quotationNumber,
    nameOf: (row) => row.customer.name,
  }))

describe("invoices list", () =>
  checks<Row & { invoiceNumber: string | null; draftNumber: string; status: string; customer: Party }>({
    path: "invoices",
    // Repair and warranty claims' invoices have their own lists.
    expected: async () => {
      const sales = { repairId: null, warrantyClaimId: null }
      return (
        (await db.invoice.count({ where: { ...recent, ...sales } })) +
        (await db.invoice.count({ where: { ...older, ...sales, status: "draft" } }))
      )
    },
    isOpen: (row) => row.status === "draft",
    numberOf: (row) => row.invoiceNumber ?? row.draftNumber,
    nameOf: (row) => row.customer.name,
  }))

describe("delivery notes list", () =>
  checks<Row & { deliveryNoteNumber: string; status: string; invoice: { customer: Party } }>({
    path: "delivery-notes",
    expected: async () =>
      (await db.deliveryNote.count({ where: recent })) + (await db.deliveryNote.count({ where: { ...older, status: "draft" } })),
    isOpen: (row) => row.status === "draft",
    numberOf: (row) => row.deliveryNoteNumber,
    nameOf: (row) => row.invoice.customer.name,
  }))

describe("internal requisitions list", () =>
  checks<Row & { internalRequisitionNumber: string; status: string; supplier: Party }>({
    path: "internal-requisitions",
    expected: async () =>
      (await db.internalRequisition.count({ where: recent })) +
      (await db.internalRequisition.count({ where: { ...older, status: { in: ["pending", "approved"] } } })) +
      (await db.internalRequisition.count({
        where: { ...older, status: { in: ["poCreated", "grnCreated"] }, goodsReceivedNotes: { none: { status: { in: ["completed", "completedIncomplete", "cancelled"] }, isDeleted: false } } },
      })),
    // An old one past approval is open only while goods are still to arrive, which the row doesn't show; the count checks it.
    isOpen: (row) => ["pending", "approved", "poCreated", "grnCreated"].includes(row.status),
    numberOf: (row) => row.internalRequisitionNumber,
    nameOf: (row) => row.supplier.name,
  }))

describe("purchase orders list", () =>
  checks<Row & { purchaseOrderNumber: string; status: string; supplier: Party }>({
    path: "purchase-orders",
    expected: async () =>
      (await db.purchaseOrder.count({ where: recent })) +
      (await db.purchaseOrder.count({ where: { ...older, status: { in: ["pending", "approved"] } } })) +
      (await db.purchaseOrder.count({
        where: { ...older, status: "grnCreated", internalRequisition: { goodsReceivedNotes: { none: { status: { in: ["completed", "completedIncomplete", "cancelled"] }, isDeleted: false } } } },
      })),
    isOpen: (row) => ["pending", "approved", "grnCreated"].includes(row.status),
    numberOf: (row) => row.purchaseOrderNumber,
    nameOf: (row) => row.supplier.name,
  }))

describe("goods received notes list", () =>
  checks<Row & { grnNumber: string; status: string; supplier: Party }>({
    path: "goods-received-notes",
    expected: async () =>
      (await db.goodsReceivedNote.count({ where: recent })) +
      (await db.goodsReceivedNote.count({ where: { ...older, status: { in: ["draft", "partiallyCompleted"] } } })),
    isOpen: (row) => ["draft", "partiallyCompleted"].includes(row.status),
    numberOf: (row) => row.grnNumber,
    nameOf: (row) => row.supplier.name,
  }))

// The overviews open on the user's own branch (decision 4 of docs/plans/warehouses.md): `branch` keeps only the orders
// made there, counted straight from the database.
describe.each([
  {
    path: "sales-orders",
    expected: (branchId: number) =>
      db.salesOrder.count({
        where: { branchId, isDeleted: false, OR: [{ quotation: null }, { quotation: { isDeleted: false } }] },
      }),
  },
  {
    path: "procurement-orders",
    expected: (branchId: number) => db.internalRequisition.count({ where: { branchId, isDeleted: false } }),
  },
])("$path branch filter", ({ path, expected }) => {
  it("keeps only the orders of that branch, and every branch without it", async () => {
    const branchId = await mainBranchId()
    const mine = await list(path, { branch: String(branchId) })
    expect(mine.total).toBe(await expected(branchId))
    expect(mine.data.every((row) => (row as Row & { branchId: number }).branchId === branchId)).toBe(true)
    expect((await list(path, {})).total).toBeGreaterThanOrEqual(mine.total)
    expect((await list(path, { branch: "2147483647" })).total).toBe(0)
  })

  it("refuses a branch that isn't an id", async () => {
    const res = await app.inject({ url: `/api/v1/${path}`, query: { branch: "all" }, headers: { cookie: viewer.cookie } })
    expect(res.statusCode).toBe(400)
  })
})
