# master-data: what every document picks from

| Module | URL | Frontend page | What it is |
|---|---|---|---|
| `customers/` | `/api/v1/customers` | `pages/Customers` | who we sell to (ids `CUST000001`) |
| `suppliers/` | `/api/v1/suppliers` | `pages/Suppliers` | who we buy from (ids `SUP00001`) |
| `products/` | `/api/v1/products` | `pages/Products` | what we sell and buy (ids `PROD000001`): price, cost, stock figures |
| `categories/` | `/api/v1/categories` | `pages/Categories` | product groups (ids `CAT0001`) |
| `accessories/` | `/api/v1/accessories` | `pages/Accessories` | parts that come in a box with their own serial (ids `ACC0001`) |
| `product-sync/` | `/api/v1/product-sync` | Admin → Product sync (`pages/ProductSync`) | product changes from Contentful (the product catalogue) |

These records have no life cycle: they are created, edited, soft-deleted (`isDeleted = true`) and restored
(`PATCH { isDeleted: false }`). Lists hide deleted rows unless `?includeDeleted=true`.

## How the browser loads them

Customers, suppliers and products are loaded whole at sign-in: `GET /<list>/sync[?since=]` sends lean rows (never
cost), and with `since` only the rows changed since then (deleted ones included). `/by-ids` sends the same rows. Each
of the three sends a live event when a row changes (`<name>.events.ts`).

## Where stock or money changes

- **Products** hold the current `price` and `cost`. Creating a product, or changing price or cost, records a
  `PriceMovement` / `CostMovement` in the same transaction.
- **Stock adjustment** (`POST /products/:id/stock-adjustments`, `PRODUCTS.ADJUST_STOCK`) is the only stock change in
  this area. It calls the warehouse stock module (`adjust`) and, for serial products, adds, registers or removes units.
  It needs approval (Admin → Approvals, screen `STOCK_ADJUSTMENTS`; `products.service.adjustments.ts`): each one is a
  `StockAdjustment` row, saved `pending` with the change as sent and no stock moved, then `approved` (stock moves,
  checked again against the stock of that moment), `rejected` with a reason, or `cancelled` by who asked. With approval
  off it is saved `approved` and applied at once, with an automatic `Approval`. Routes: `GET /products/stock-adjustments`
  (paged, `status`, `productId`) and `GET /products/stock-adjustments/:adjustmentId` (`STOCK_ADJUSTMENTS.VIEW`),
  `POST …/:adjustmentId/approve` (`STOCK_ADJUSTMENTS.APPROVE`), `…/reject` with a reason (`STOCK_ADJUSTMENTS.REJECT`),
  `…/cancel` (`PRODUCTS.ADJUST_STOCK`, only who asked). Each answers `{ adjustment, approvals, product }`.
- A product holding stock can't be deleted (`409 PRODUCT_HAS_STOCK`); a category used by active products can't either.
- A customer's `isActive`, `isDormant`, `lastInvoiceDate` and `totalInvoices` are set by the system from invoices.
- Product images go straight from the browser to Cloudflare R2 (`products.images.ts` gives a signed upload URL).
- `GET`/`PUT /products/:id/accessories` (what comes in each product's box) use the product's keys, on purpose.

## Product sync (Contentful)

| File | Does |
|---|---|
| `product-sync.contentful.ts` | reads Contentful (read only) |
| `product-sync.scheduler.ts` | runs the check on a schedule |
| `product-sync.service.check.ts` | finds what changed in Contentful |
| `product-sync.service.list.ts` | lists the waiting changes |
| `product-sync.service.sync.ts` | writes a change into the product |
| `product-sync.rules.*.ts` | pure rules: the CMS product shape, comparing, warnings |
| `product-sync.row.ts` | the row shape of a change |

A change is `pending`, `synced`, `autoSynced` or `superseded`. Plan: `docs/plans/contentful-products.md`.
