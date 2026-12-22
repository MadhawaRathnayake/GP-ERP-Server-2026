import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import fp from "fastify-plugin"
import type { App } from "#app.js"
import type { CurrentUser } from "#security/current-user.js"

// Boots the real app with Postgres/Redis stubbed out: checks route wiring, access control and the generated API docs
// without any services running.

const { SESSION_ID, user } = vi.hoisted(() => ({
  SESSION_ID: "valid-test-session",
  // Signed in, but with no permissions.
  user: {
    id: "USER00001",
    name: "Test",
    email: "t@test.local",
    roleId: "ROLE0001",
    roleName: "No access",
    branch: { id: 1, code: "01", name: "Main Branch" },
    isSuperAdmin: false,
    permissions: [],
  } as CurrentUser,
}))

vi.mock("#core/connections.plugin.js", () => ({ default: fp(async () => {}, { name: "connections" }) }))
// The real dbEvents and listenTo stay (the stock module subscribes at startup); only the Postgres connection is skipped.
vi.mock("#cache/db-events.plugin.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("#cache/db-events.plugin.js")>()),
  default: fp(async () => {}, { name: "db-events" }),
}))
vi.mock("#security/permissions-sync.plugin.js", () => ({ default: fp(async () => {}, { name: "permissions-sync" }) }))
vi.mock("#security/sessions.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("#security/sessions.js")>()
  return {
    ...actual,
    sessions: {
      ...actual.sessions,
      touch: async (id: string) => (id === SESSION_ID ? { userId: user.id, createdAt: new Date().toISOString() } : null),
    },
  }
})
vi.mock("#security/current-user.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("#security/current-user.js")>()),
  getCurrentUser: async () => user,
}))

let app: App
const signedIn = { cookie: `sid=${SESSION_ID}` }
const aProductId = "PROD000002"
const aCategoryId = "CAT0002"
const aCustomerId = "CUST000002"
const aSupplierId = "SUP00002"
const aQuotationId = 2
const anInvoiceId = 3
const aDeliveryNoteId = 4
const anInternalRequisitionId = 5
const aPurchaseOrderId = 6
const aGoodsReceivedNoteId = 7
const aUserId = "USER00002"
const aRoleId = "ROLE0002"

beforeAll(async () => {
  const { buildApp } = await import("#app.js")
  app = await buildApp()
  await app.ready()
})

afterAll(() => app.close())

describe("app wiring", () => {
  it("mounts every module under /api/v1/<folder>", () => {
    const routes = app.printRoutes({ commonPrefix: false })
    for (const path of ["/api/v1/products", "/api/v1/product-sync", "/api/v1/categories", "/api/v1/accessories", "/api/v1/serial-items", "/api/v1/customers", "/api/v1/suppliers", "/api/v1/quotations", "/api/v1/invoices", "/api/v1/delivery-notes", "/api/v1/sales-orders", "/api/v1/internal-requisitions", "/api/v1/purchase-orders", "/api/v1/goods-received-notes", "/api/v1/repair-received-notes", "/api/v1/repairs", "/api/v1/troubleshoots", "/api/v1/warranty-invoices", "/api/v1/procurement-orders","/api/v1/stock", "/api/v1/events", "/api/v1/dropdowns", "/api/v1/approvals", "/api/v1/users", "/api/v1/roles", "/api/v1/branches", "/api/v1/warehouses", "/api/v1/permissions", "/api/v1/settings", "/api/v1/auth/login", "/api/v1/health"]) {
      expect(routes).toContain(path)
    }
  })

  it.each(["/api/v1/products", "/api/v1/customers", "/api/v1/users", "/api/v1/settings", "/api/v1/branches", "/api/v1/warehouses", "/api/v1/events", "/api/v1/auth/me"])("%s needs a session by default", async (url) => {
    const res = await app.inject({ url })
    expect(res.statusCode).toBe(401)
    expect(res.json().error).toMatchObject({ code: "UNAUTHENTICATED", requestId: expect.any(String) })
    expect(res.headers["x-request-id"]).toBe(res.json().error.requestId)
  })

  // Contentful calls it without a session: only the shared secret lets it start a sync.
  it.each([[{}], [{ "x-webhook-secret": "wrong-secret-of-some-length" }]])("the product sync webhook refuses a missing or wrong secret", async (headers) => {
    const res = await app.inject({ url: "/api/v1/product-sync/webhook", headers })
    expect(res.statusCode).toBe(401)
    expect(res.json().error.message).toContain("X-Webhook-Secret")
  })

  // Every route that requires a permission, and which one. A route losing its `permission` config fails this test.
  it.each([
    ["GET", "/api/v1/products", "PRODUCTS.VIEW"],
    ["GET", "/api/v1/products/sync", "PRODUCTS.VIEW"],
    ["GET", "/api/v1/products/by-ids?ids=PROD000001", "PRODUCTS.VIEW"],
    ["GET", `/api/v1/products/${aProductId}`, "PRODUCTS.VIEW"],
    ["POST", "/api/v1/products", "PRODUCTS.CREATE"],
    ["POST", "/api/v1/products/image-upload-url", "PRODUCTS.EDIT"],
    ["PATCH", `/api/v1/products/${aProductId}`, "PRODUCTS.EDIT"],
    ["DELETE", `/api/v1/products/${aProductId}`, "PRODUCTS.DELETE"],
    ["POST", `/api/v1/products/${aProductId}/stock-adjustments`, "PRODUCTS.ADJUST_STOCK"],
    ["GET", "/api/v1/products/stock-adjustments", "STOCK_ADJUSTMENTS.VIEW or PRODUCTS.ADJUST_STOCK"],
    ["GET", "/api/v1/products/stock-adjustments/1", "STOCK_ADJUSTMENTS.VIEW or PRODUCTS.ADJUST_STOCK"],
    ["POST", "/api/v1/products/stock-adjustments/1/approve", "STOCK_ADJUSTMENTS.APPROVE"],
    ["POST", "/api/v1/products/stock-adjustments/1/reject", "STOCK_ADJUSTMENTS.REJECT"],
    ["POST", "/api/v1/products/stock-adjustments/1/cancel", "PRODUCTS.ADJUST_STOCK"],
    ["GET", `/api/v1/products/${aProductId}/accessories`, "PRODUCTS.VIEW"],
    ["PUT", `/api/v1/products/${aProductId}/accessories`, "PRODUCTS.EDIT"],
    ["GET", "/api/v1/product-sync/summary", "PRODUCT_SYNC.VIEW"],
    ["POST", "/api/v1/product-sync/check", "PRODUCT_SYNC.CHECK"],
    ["GET", "/api/v1/product-sync/changes", "PRODUCT_SYNC.VIEW"],
    ["POST", "/api/v1/product-sync/changes/sync-all", "PRODUCT_SYNC.SYNC"],
    ["POST", "/api/v1/product-sync/changes/1/sync", "PRODUCT_SYNC.SYNC"],
    ["GET", "/api/v1/accessories", "ACCESSORIES.VIEW"],
    ["GET", "/api/v1/accessories/ACC0001", "ACCESSORIES.VIEW"],
    ["POST", "/api/v1/accessories", "ACCESSORIES.CREATE"],
    ["PATCH", "/api/v1/accessories/ACC0001", "ACCESSORIES.EDIT"],
    ["DELETE", "/api/v1/accessories/ACC0001", "ACCESSORIES.DELETE"],
    ["GET", "/api/v1/serial-items", "SERIAL_ITEMS.VIEW"],
    ["GET", "/api/v1/serial-items/stock-check", "SERIAL_ITEMS.VIEW"],
    ["POST", "/api/v1/serial-items/check", "SERIAL_ITEMS.VIEW"],
    ["GET", "/api/v1/serial-items/1", "SERIAL_ITEMS.VIEW"],
    ["PATCH", "/api/v1/serial-items/1", "SERIAL_ITEMS.EDIT"],
    ["GET", "/api/v1/stock", "PRODUCTS.VIEW"],
    ["GET", "/api/v1/categories", "CATEGORY.VIEW"],
    ["GET", `/api/v1/categories/${aCategoryId}`, "CATEGORY.VIEW"],
    ["POST", "/api/v1/categories", "CATEGORY.CREATE"],
    ["PATCH", `/api/v1/categories/${aCategoryId}`, "CATEGORY.EDIT"],
    ["DELETE", `/api/v1/categories/${aCategoryId}`, "CATEGORY.DELETE"],
    ["GET", "/api/v1/customers", "CUSTOMERS.VIEW"],
    ["GET", "/api/v1/customers/sync", "CUSTOMERS.VIEW"],
    ["GET", "/api/v1/customers/by-ids?ids=CUST000001", "CUSTOMERS.VIEW"],
    ["GET", `/api/v1/customers/${aCustomerId}`, "CUSTOMERS.VIEW"],
    ["POST", "/api/v1/customers", "CUSTOMERS.CREATE"],
    ["PATCH", `/api/v1/customers/${aCustomerId}`, "CUSTOMERS.EDIT"],
    ["DELETE", `/api/v1/customers/${aCustomerId}`, "CUSTOMERS.DELETE"],
    ["GET", "/api/v1/suppliers", "SUPPLIERS.VIEW"],
    ["GET", "/api/v1/suppliers/sync", "SUPPLIERS.VIEW"],
    ["GET", "/api/v1/suppliers/by-ids?ids=SUP00001", "SUPPLIERS.VIEW"],
    ["GET", `/api/v1/suppliers/${aSupplierId}`, "SUPPLIERS.VIEW"],
    ["POST", "/api/v1/suppliers", "SUPPLIERS.CREATE"],
    ["PATCH", `/api/v1/suppliers/${aSupplierId}`, "SUPPLIERS.EDIT"],
    ["DELETE", `/api/v1/suppliers/${aSupplierId}`, "SUPPLIERS.DELETE"],
    ["GET", "/api/v1/quotations", "QUOTATIONS.VIEW"],
    ["GET", "/api/v1/quotations/by-ids?ids=1", "QUOTATIONS.VIEW"],
    ["GET", "/api/v1/quotations/sales-managers", "QUOTATIONS.VIEW"],
    ["GET", `/api/v1/quotations/${aQuotationId}`, "QUOTATIONS.VIEW"],
    ["POST", "/api/v1/quotations", "QUOTATIONS.CREATE"],
    ["PATCH", `/api/v1/quotations/${aQuotationId}`, "QUOTATIONS.VIEW"],
    ["DELETE", `/api/v1/quotations/${aQuotationId}`, "QUOTATIONS.DELETE"],
    ["GET", "/api/v1/invoices", "INVOICES.VIEW"],
    ["GET", "/api/v1/invoices/by-ids?ids=1", "INVOICES.VIEW"],
    ["GET", "/api/v1/invoices/sales-managers", "INVOICES.CREATE_DIRECT"],
    ["GET", `/api/v1/invoices/${anInvoiceId}`, "INVOICES.VIEW"],
    ["POST", "/api/v1/invoices", "INVOICES.CREATE"],
    ["POST", "/api/v1/invoices/direct", "INVOICES.CREATE_DIRECT"],
    ["PATCH", `/api/v1/invoices/${anInvoiceId}`, "INVOICES.EDIT"],
    ["POST", `/api/v1/invoices/${anInvoiceId}/finalize`, "INVOICES.FINALIZE"],
    ["POST", `/api/v1/invoices/${anInvoiceId}/cancel`, "INVOICES.CANCEL"],
    ["GET", "/api/v1/invoices/item-preparers", "INVOICES.SET_PREPARER"],
    ["POST", `/api/v1/invoices/${anInvoiceId}/item-preparer`, "INVOICES.SET_PREPARER"],
    ["POST", `/api/v1/invoices/${anInvoiceId}/cancel/approve`, "INVOICES.APPROVE_CANCEL"],
    ["POST", `/api/v1/invoices/${anInvoiceId}/cancel/reject`, "INVOICES.REJECT_CANCEL"],
    ["POST", `/api/v1/invoices/${anInvoiceId}/cancel/withdraw`, "INVOICES.CANCEL"],
    ["POST", `/api/v1/invoices/${anInvoiceId}/delivery-note`, "INVOICES.CREATE_DELIVERY_NOTE"],
    ["POST", `/api/v1/invoices/${anInvoiceId}/serials/scan`, "INVOICES.ADD_SERIALS"],
    ["DELETE", `/api/v1/invoices/${anInvoiceId}/serials/1`, "INVOICES.ADD_SERIALS"],
    ["GET", "/api/v1/delivery-notes", "DELIVERY_NOTES.VIEW"],
    ["GET", "/api/v1/delivery-notes/by-ids?ids=1", "DELIVERY_NOTES.VIEW"],
    ["GET", "/api/v1/delivery-notes/item-verifiers", "DELIVERY_NOTES.SET_VERIFIER"],
    ["GET", "/api/v1/delivery-notes/item-issuers", "DELIVERY_NOTES.SET_ISSUER"],
    ["GET", `/api/v1/delivery-notes/${aDeliveryNoteId}`, "DELIVERY_NOTES.VIEW"],
    ["POST", `/api/v1/delivery-notes/${aDeliveryNoteId}/verifier`, "DELIVERY_NOTES.SET_VERIFIER"],
    ["POST", `/api/v1/delivery-notes/${aDeliveryNoteId}/issuer`, "DELIVERY_NOTES.SET_ISSUER"],
    ["POST", `/api/v1/delivery-notes/${aDeliveryNoteId}/cancel`, "DELIVERY_NOTES.CANCEL"],
    ["GET", "/api/v1/sales-orders", "SALES_OVERVIEW.VIEW"],
    ["GET", "/api/v1/sales-orders/1", "SALES_OVERVIEW.VIEW"],
    ["GET", "/api/v1/invoice-report?from=2026-12-01&to=2026-12-31", "INVOICE_REPORT.VIEW"],
    ["GET", "/api/v1/invoice-report/excel?from=2026-12-01&to=2026-12-31", "INVOICE_REPORT.VIEW"],
    ["GET", "/api/v1/item-report?from=2026-12-01&to=2026-12-31", "ITEM_REPORT.VIEW"],
    ["GET", "/api/v1/item-report/excel?from=2026-12-01&to=2026-12-31", "ITEM_REPORT.VIEW"],
    ["GET", "/api/v1/quotation-report?from=2026-12-01&to=2026-12-31", "QUOTATION_REPORT.VIEW"],
    ["GET", "/api/v1/quotation-report/excel?from=2026-12-01&to=2026-12-31", "QUOTATION_REPORT.VIEW"],
    ["GET", "/api/v1/sales-summary?month=2026-12", "SALES_SUMMARY.VIEW"],
    ["GET", "/api/v1/internal-requisitions", "INTERNAL_REQUISITIONS.VIEW"],
    ["GET", "/api/v1/internal-requisitions/by-ids?ids=1", "INTERNAL_REQUISITIONS.VIEW"],
    ["GET", `/api/v1/internal-requisitions/${anInternalRequisitionId}`, "INTERNAL_REQUISITIONS.VIEW"],
    ["POST", "/api/v1/internal-requisitions", "INTERNAL_REQUISITIONS.CREATE"],
    ["PATCH", `/api/v1/internal-requisitions/${anInternalRequisitionId}`, "INTERNAL_REQUISITIONS.EDIT"],
    ["POST", `/api/v1/internal-requisitions/${anInternalRequisitionId}/approve`, "INTERNAL_REQUISITIONS.APPROVE"],
    ["POST", `/api/v1/internal-requisitions/${anInternalRequisitionId}/reject`, "INTERNAL_REQUISITIONS.REJECT"],
    ["POST", `/api/v1/internal-requisitions/${anInternalRequisitionId}/cancel`, "INTERNAL_REQUISITIONS.CANCEL"],
    ["POST", `/api/v1/internal-requisitions/${anInternalRequisitionId}/goods-received-note`, "GOODS_RECEIVED_NOTES.CREATE"],
    ["GET", "/api/v1/purchase-orders", "PURCHASE_ORDERS.VIEW"],
    ["GET", "/api/v1/purchase-orders/by-ids?ids=1", "PURCHASE_ORDERS.VIEW"],
    ["GET", `/api/v1/purchase-orders/${aPurchaseOrderId}`, "PURCHASE_ORDERS.VIEW"],
    ["POST", "/api/v1/purchase-orders", "PURCHASE_ORDERS.CREATE"],
    ["PATCH", `/api/v1/purchase-orders/${aPurchaseOrderId}`, "PURCHASE_ORDERS.EDIT"],
    ["POST", `/api/v1/purchase-orders/${aPurchaseOrderId}/approve`, "PURCHASE_ORDERS.APPROVE"],
    ["POST", `/api/v1/purchase-orders/${aPurchaseOrderId}/reject`, "PURCHASE_ORDERS.REJECT"],
    ["POST", `/api/v1/purchase-orders/${aPurchaseOrderId}/cancel`, "PURCHASE_ORDERS.CANCEL"],
    ["POST", `/api/v1/purchase-orders/${aPurchaseOrderId}/goods-received-note`, "GOODS_RECEIVED_NOTES.CREATE"],
    ["GET", "/api/v1/goods-received-notes", "GOODS_RECEIVED_NOTES.VIEW"],
    ["GET", "/api/v1/goods-received-notes/by-ids?ids=1", "GOODS_RECEIVED_NOTES.VIEW"],
    ["GET", `/api/v1/goods-received-notes/orders/${anInternalRequisitionId}`, "GOODS_RECEIVED_NOTES.VIEW"],
    ["GET", `/api/v1/goods-received-notes/${aGoodsReceivedNoteId}`, "GOODS_RECEIVED_NOTES.VIEW"],
    ["POST", `/api/v1/goods-received-notes/${aGoodsReceivedNoteId}/deliveries`, "GOODS_RECEIVED_NOTES.EDIT"],
    ["PUT", `/api/v1/goods-received-notes/${aGoodsReceivedNoteId}/deliveries/1`, "GOODS_RECEIVED_NOTES.EDIT"],
    ["POST", `/api/v1/goods-received-notes/${aGoodsReceivedNoteId}/mark-partially-completed`, "GOODS_RECEIVED_NOTES.COMPLETE"],
    ["POST", `/api/v1/goods-received-notes/${aGoodsReceivedNoteId}/complete`, "GOODS_RECEIVED_NOTES.COMPLETE"],
    ["POST", `/api/v1/goods-received-notes/${aGoodsReceivedNoteId}/complete-incomplete`, "GOODS_RECEIVED_NOTES.COMPLETE"],
    ["POST", `/api/v1/goods-received-notes/${aGoodsReceivedNoteId}/cancel`, "GOODS_RECEIVED_NOTES.CANCEL"],
    ["POST", `/api/v1/goods-received-notes/${aGoodsReceivedNoteId}/serials`, "GOODS_RECEIVED_NOTES.ADD_SERIALS"],
    ["GET", "/api/v1/repair-received-notes", "REPAIR_RECEIVED_NOTES.VIEW"],
    ["GET", "/api/v1/repair-received-notes/by-ids?ids=1", "REPAIR_RECEIVED_NOTES.VIEW"],
    ["GET", "/api/v1/repair-received-notes/technicians", "REPAIR_RECEIVED_NOTES.VIEW"],
    ["GET", "/api/v1/repair-received-notes/serial-lookup?serialNumber=SN1", "REPAIR_RECEIVED_NOTES.VIEW"],
    ["GET", "/api/v1/repair-received-notes/1", "REPAIR_RECEIVED_NOTES.VIEW"],
    ["POST", "/api/v1/repair-received-notes", "REPAIR_RECEIVED_NOTES.CREATE"],
    ["PATCH", "/api/v1/repair-received-notes/1", "REPAIR_RECEIVED_NOTES.EDIT"],
    ["POST", "/api/v1/repair-received-notes/1/confirm", "REPAIR_RECEIVED_NOTES.CONFIRM"],
    ["POST", "/api/v1/repair-received-notes/1/cancel", "REPAIR_RECEIVED_NOTES.CANCEL"],
    ["POST", "/api/v1/repair-received-notes/1/reopen", "REPAIR_RECEIVED_NOTES.REOPEN"],
    ["GET", "/api/v1/repairs", "REPAIRS.VIEW"],
    ["GET", "/api/v1/repairs/by-ids?ids=1", "REPAIRS.VIEW"],
    ["GET", "/api/v1/repairs/technicians", "REPAIRS.VIEW"],
    ["GET", "/api/v1/repairs/1", "REPAIRS.VIEW"],
    ["POST", "/api/v1/repairs", "REPAIRS.CREATE"],
    ["PATCH", "/api/v1/repairs/1", "REPAIRS.EDIT"],
    ["POST", "/api/v1/repairs/1/serials", "REPAIRS.EDIT"],
    ["DELETE", "/api/v1/repairs/1/serials/1", "REPAIRS.EDIT"],
    ["POST", "/api/v1/repairs/1/complete", "REPAIRS.COMPLETE"],
    ["POST", "/api/v1/repairs/1/reopen", "REPAIRS.REOPEN"],
    ["GET", "/api/v1/troubleshoots", "TROUBLESHOOTS.VIEW"],
    ["GET", "/api/v1/troubleshoots/by-ids?ids=1", "TROUBLESHOOTS.VIEW"],
    ["GET", "/api/v1/troubleshoots/1", "TROUBLESHOOTS.VIEW"],
    ["POST", "/api/v1/troubleshoots", "TROUBLESHOOTS.CREATE"],
    ["PATCH", "/api/v1/troubleshoots/1", "TROUBLESHOOTS.EDIT"],
    ["DELETE", "/api/v1/troubleshoots/1", "TROUBLESHOOTS.DELETE"],
    ["POST", "/api/v1/troubleshoots/1/confirm-replacement", "TROUBLESHOOTS.CONFIRM_REPLACEMENT"],
    ["GET", "/api/v1/troubleshoots/1/email", "TROUBLESHOOTS.SEND_EMAIL"],
    ["POST", "/api/v1/troubleshoots/1/send-email", "TROUBLESHOOTS.SEND_EMAIL"],
    ["PUT", "/api/v1/troubleshoots/1/fee", "TROUBLESHOOTS.SET_FEE"],
    ["POST", "/api/v1/troubleshoots/1/cancel", "TROUBLESHOOTS.CANCEL"],
    ["GET", "/api/v1/warranty-invoices", "WARRANTY_INVOICES.VIEW"],
    ["GET", "/api/v1/warranty-invoices/by-ids?ids=1", "WARRANTY_INVOICES.VIEW"],
    ["GET", "/api/v1/warranty-invoices/1", "WARRANTY_INVOICES.VIEW"],
    ["POST", "/api/v1/warranty-invoices", "WARRANTY_INVOICES.CREATE"],
    ["PATCH", "/api/v1/warranty-invoices/1", "WARRANTY_INVOICES.EDIT"],
    ["POST", "/api/v1/warranty-invoices/1/confirm-payment", "WARRANTY_INVOICES.CONFIRM_PAYMENT"],
    ["POST", "/api/v1/warranty-invoices/1/confirm-credit", "WARRANTY_INVOICES.CONFIRM_CREDIT"],
    ["POST", "/api/v1/warranty-invoices/1/undo-confirmation", "WARRANTY_INVOICES.UNDO_CONFIRMATION"],
    ["POST", "/api/v1/warranty-invoices/1/finalize", "WARRANTY_INVOICES.FINALIZE"],
    ["POST", "/api/v1/warranty-invoices/1/cancel", "WARRANTY_INVOICES.CANCEL"],
    ["POST", "/api/v1/warranty-invoices/1/serials/scan", "WARRANTY_INVOICES.ADD_SERIALS"],
    ["DELETE", "/api/v1/warranty-invoices/1/serials/1", "WARRANTY_INVOICES.ADD_SERIALS"],
    ["GET", "/api/v1/repair-invoices", "REPAIR_INVOICES.VIEW"],
    ["GET", "/api/v1/repair-invoices/by-ids?ids=1", "REPAIR_INVOICES.VIEW"],
    ["GET", "/api/v1/repair-invoices/1", "REPAIR_INVOICES.VIEW"],
    ["POST", "/api/v1/repair-invoices", "REPAIR_INVOICES.CREATE"],
    ["PATCH", "/api/v1/repair-invoices/1", "REPAIR_INVOICES.EDIT"],
    ["POST", "/api/v1/repair-invoices/1/confirm-payment", "REPAIR_INVOICES.CONFIRM_PAYMENT"],
    ["POST", "/api/v1/repair-invoices/1/confirm-credit", "REPAIR_INVOICES.CONFIRM_CREDIT"],
    ["POST", "/api/v1/repair-invoices/1/undo-confirmation", "REPAIR_INVOICES.UNDO_CONFIRMATION"],
    ["POST", "/api/v1/repair-invoices/1/finalize", "REPAIR_INVOICES.FINALIZE"],
    ["POST", "/api/v1/repair-invoices/1/cancel", "REPAIR_INVOICES.CANCEL"],
    ["GET", "/api/v1/procurement-orders", "PURCHASE_OVERVIEW.VIEW"],
    ["GET", `/api/v1/procurement-orders/${anInternalRequisitionId}`, "PURCHASE_OVERVIEW.VIEW"],
    ["GET", "/api/v1/dropdowns", "DROPDOWNS.VIEW"],
    ["PATCH", "/api/v1/dropdowns/SALES_MANAGER", "DROPDOWNS.EDIT"],
    ["GET", "/api/v1/approvals/rules", "APPROVALS.VIEW"],
    ["PATCH", "/api/v1/approvals/rules/INTERNAL_REQUISITIONS", "APPROVALS.EDIT"],
    ["GET", "/api/v1/users", "USERS.VIEW"],
    ["GET", `/api/v1/users/${aUserId}`, "USERS.VIEW"],
    ["POST", "/api/v1/users", "USERS.CREATE"],
    ["PATCH", `/api/v1/users/${aUserId}`, "USERS.EDIT"],
    ["DELETE", `/api/v1/users/${aUserId}`, "USERS.EDIT"],
    ["GET", "/api/v1/roles", "ROLES.VIEW"],
    ["GET", `/api/v1/roles/${aRoleId}`, "ROLES.VIEW"],
    ["POST", "/api/v1/roles", "ROLES.CREATE"],
    ["PATCH", `/api/v1/roles/${aRoleId}`, "ROLES.EDIT"],
    ["GET", "/api/v1/permissions", "ROLES.VIEW"],
    ["POST", "/api/v1/branches", "BRANCHES.CREATE"],
    ["PATCH", "/api/v1/branches/2", "BRANCHES.EDIT"],
    ["DELETE", "/api/v1/branches/2", "BRANCHES.DELETE"],
    ["POST", "/api/v1/warehouses", "WAREHOUSES.CREATE"],
    ["PATCH", "/api/v1/warehouses/2", "WAREHOUSES.EDIT"],
    ["DELETE", "/api/v1/warehouses/2", "WAREHOUSES.DELETE"],
    ["PATCH", "/api/v1/settings", "SETTINGS.EDIT"],
  ] as const)("%s %s requires %s", async (method, url, permission) => {
    const res = await app.inject({ method, url, headers: signedIn, payload: method === "GET" || method === "DELETE" ? undefined : {} })
    expect(res.statusCode).toBe(403)
    expect(res.json().error).toMatchObject({ code: "FORBIDDEN", details: { permission } })
  })

  it("lets only invoice viewers and the screens that take items back find invoices", async () => {
    const res = await app.inject({ url: "/api/v1/invoices/find?reference=SN123", headers: signedIn })
    expect(res.statusCode).toBe(403)
    expect(res.json().error).toMatchObject({
      code: "FORBIDDEN",
      details: { permission: "INVOICES.VIEW or REPAIR_RECEIVED_NOTES.CREATE or REPAIR_RECEIVED_NOTES.EDIT or TROUBLESHOOTS.CREATE or TROUBLESHOOTS.EDIT" },
    })
  })

  it("lets any signed-in user read their own profile", async () => {
    const res = await app.inject({ url: "/api/v1/auth/me", headers: signedIn })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual(user)
  })

  it("lets the frontend origin send every method the API uses, with cookies", async () => {
    for (const method of ["POST", "PATCH", "DELETE"]) {
      const res = await app.inject({
        method: "OPTIONS",
        url: `/api/v1/users/${aUserId}`,
        headers: { origin: "http://localhost:5173", "access-control-request-method": method },
      })
      expect(res.statusCode).toBe(204)
      expect(res.headers["access-control-allow-origin"]).toBe("http://localhost:5173")
      expect(res.headers["access-control-allow-credentials"]).toBe("true")
      expect(String(res.headers["access-control-allow-methods"])).toContain(method)
    }
  })

  it("validates login input before touching the database", async () => {
    const res = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email: "not-an-email" } })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("VALIDATION_ERROR")
  })

  it("returns the standard error shape for unknown routes", async () => {
    const res = await app.inject({ url: "/api/v1/nope" })
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe("ROUTE_NOT_FOUND")
  })

  it("documents tag, session security and permission per route", async () => {
    const spec = (await app.inject({ url: "/docs/json" })).json()
    const createUser = spec.paths["/api/v1/users/"].post
    expect(createUser.tags).toEqual(["users"])
    expect(createUser.security).toEqual([{ session: [] }])
    expect(createUser.description).toContain("`USERS.CREATE`")

    const userSchema = createUser.responses["201"].content["application/json"].schema
    expect(Object.keys(userSchema.properties)).toEqual(expect.arrayContaining(["createdBy", "createdAt", "modifiedBy", "modifiedAt", "isDeleted"]))
    expect(Object.keys(userSchema.properties)).not.toContain("passwordHash")

    const price = spec.paths["/api/v1/products/{id}"].get.responses["200"].content["application/json"].schema.properties.price
    expect(price.type).toBe("number")

    expect(spec.paths["/api/v1/auth/login"].post.security).toBeUndefined()
  })
})
