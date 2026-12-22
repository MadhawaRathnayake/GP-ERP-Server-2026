# src/modules: what the app does

Every business feature is one **module** folder, and modules are grouped by **area**. The area names match the
frontend's sidebar sections, so a screen in `../GP-ERP-Client/src/pages` is easy to trace to its server code.

## The areas

| Area | Modules | What it is about | README |
|---|---|---|---|
| `master-data/` | customers, suppliers, products, categories, accessories, product-sync | the records every document picks from | [master-data](master-data/README.md) |
| `sales/` | quotations, invoices, delivery-notes, sales-overview | selling: quote, invoice, deliver | [sales](sales/README.md) |
| `procurement/` | internal-requisitions, purchase-orders, goods-received-notes, purchase-overview | buying: request, order, receive | [procurement](procurement/README.md) |
| `warehouse/` | stock, stock-transfers, serial-items, warehouses | where goods are and how many | [warehouse](warehouse/README.md) |
| `after-sales/` | repair-received-notes, repairs, repair-invoices, troubleshoots, warranty-invoices | repairs and warranty replacements | [after-sales](after-sales/README.md) |
| `admin/` | users, roles, permissions, branches, settings, dropdowns, approvals, countries | who may do what, company settings | [admin](admin/README.md) |
| `system/` | auth, numbers, events, health | sign-in, document numbers, live updates, health check | [system](system/README.md) |
| `reports/` | revenue | figures for management (the reports module grows here) | [reports](reports/README.md) |
| `old-erp-migration/` | none: a command, not an API | moving the old ERP's data; removed when the old ERP is retired | [old-erp-migration](old-erp-migration/README.md) |

## How a module is mounted

`src/app.ts` finds every `src/modules/<area>/<name>/<name>.routes.ts` by itself and mounts it at `/api/v1/<name>`.
Nobody edits `app.ts` to add a module. The area is **not** part of the URL: `sales/invoices` is `/api/v1/invoices`.

Two modules keep an older URL so the frontend keeps working: a routes file may export `urlPrefix`.

| Folder | URL |
|---|---|
| `sales/sales-overview/` | `/api/v1/sales-orders` (`export const urlPrefix = "/sales-orders"`) |
| `procurement/purchase-overview/` | `/api/v1/procurement-orders` (`export const urlPrefix = "/procurement-orders"`) |

Their permission keys (`SALES_OVERVIEW.*`, `PURCHASE_OVERVIEW.*`) and Prisma models (`SalesOrder`, …) did not change either.

## The fixed files of a module

Every module has only the files it needs, and each file name has one meaning:

| File | Holds | Never holds |
|---|---|---|
| `<name>.routes.ts` | the URLs: schema, permission, cache tables, then one service call | business logic |
| `<name>.schema.ts` | zod checks for request bodies and response shapes; types come from `z.infer` | database access |
| `<name>.service.ts` | the steps: reads, writes, transactions, locks; takes plain arguments and an `Actor` | `request` / `reply` |
| `<name>.rules.ts` | pure business rules (which status allows what, amounts, checks): no database, no I/O, unit tested | database access |
| `<name>.errors.ts` | the module's `AppError` subclasses (a code and a sentence a user understands) | |
| `<name>.events.ts` | the live events the module sends to browsers | |
| `tests/` | every test of the module: `*.test.ts` (unit, no database) and `*.int.test.ts` (real database) | |

A part too big for one file is split by meaning, and the name says which kind it is:

| Name | Kind | Examples |
|---|---|---|
| `<name>.service.<part>.ts` | more database steps of the module | `invoices.service.stock.ts`, `invoices.service.serials.ts`, `repairs.service.parts.ts`, `roles.service.access.ts` |
| `<name>.rules.<part>.ts` | more pure rules | `sales-overview.rules.lifecycle.ts`, `quotations.rules.permissions.ts` |
| `<name>.<system>.ts` | talking to an outside system | `product-sync.contentful.ts`, `product-sync.scheduler.ts`, `troubleshoots.email.ts`, `products.images.ts` (Cloudflare R2) |

Two names fit none of these and are kept because they are clear: `product-sync.row.ts` (the row shape of a sync change).

## Where to start reading when debugging

1. **`<name>.routes.ts`**: find the URL the browser called (the network tab shows it). It names the permission and
   the one service function it calls.
2. **`<name>.service.ts`** (or a `service.<part>` file): that function, step by step: load and lock, check, write,
   in one transaction.
3. **`<name>.rules.ts`**: the decision the service asked for (is this status change allowed, what is the total).
4. **Other modules**: a service calls another module's exported service function, never its tables. Stock changes are
   always in `warehouse/stock/stock.service.ts`; numbers in `system/numbers`; approvals in `admin/approvals`.

The error code in the response (`409 NOT_ENOUGH_STOCK`) is the class name in an `*.errors.ts` file or in
`src/platform/http/errors.ts`; search for it.

## Rules between modules

| # | Rule | Why | Enforced by |
|---|---|---|---|
| 1 | Dependencies point down: `routes → service → (rules, other modules' services) → platform`. | A change to a feature can't break the platform. | ESLint (`eslint.config.js`) |
| 2 | `platform/` never imports `modules/` or `app.ts`. | No circular dependencies. Shared code moves into platform. | ESLint |
| 3 | Imports across folders use a `#alias` (`#modules/sales/invoices/invoices.service.js`); inside a module folder `./x.js`; a test reaches its module with `../x.js`. | Moving a file never breaks other imports. | ESLint |
| 4 | Services never touch `request` / `reply`. | A route, a job and a test can call the same function. | review |
| 5 | A module uses another module's exported service, rules, schema or errors, never its routes or private helpers, and never writes the other module's tables. | Each module owns its data. | review |

## Functions modules share

The ones taking a `tx` run inside the caller's transaction.

| Function | Owner | Called by |
|---|---|---|
| `receive`, `commit`, `release`, `issue`, `returnIssued`, `adjust`, `unissue`, and for transfers `reserve`, `unreserve`, `reserveForInvoice`, `unreserveForInvoice`, `send`, `receiveTransfer`, `receiveForInvoice` (tx, …): the only way stock figures change, each writing a `StockMovement` | `warehouse/stock` | products (adjustments), invoices, delivery-notes, goods-received-notes, stock-transfers, repairs; warranty-invoices through `invoices.service.stock.ts` |
| `invoiceStockOnTransfers(tx, invoiceId)`: an invoice's committed stock that is on stock transfers | `warehouse/stock-transfers` | invoices (cancel), delivery-notes (verify, issue) |
| `addUnits`, `removeUnits`, `countUnitsInStock` (tx, …) and every rule about serial units | `warehouse/serial-items` (`serial-items.service.units.ts`) | products, goods-received-notes, invoices, delivery-notes, repairs |
| `nextDocumentNumber(tx, type, branchId, { draft })` | `system/numbers` | every document |
| `readRequestKey()`, `documentMadeWith(tx, table, key)`: every document create takes `Idempotency-Key`, so a repeated create returns the first document | `platform/http/requestKey.ts` | every document create |
| `referenceNumbers()`, `assertReferencesFit()`: the old invoice and unit an after-sales document is about | `sales/quotations` (`quotations.service.references.ts`) | repair-received-notes, troubleshoots |
| `documentAmounts`, `lineAmounts()`, `roundMoney()`: line and document amounts | `platform/money` | quotations, invoices, purchase-orders, repair-invoices, warranty-invoices |
| `revenue(filter, client?)`, `checkInvoiceAmounts()` | `reports/revenue` | reports (no routes yet) |
| `listProductAccessories()`, `setProductAccessories()` | `master-data/accessories` | products (`/products/:id/accessories`) |
| `createDraftGoodsReceivedNote(tx, …)` | `procurement/goods-received-notes` | internal-requisitions, purchase-orders (their create-GRN step) |
| `dropdownUsers()`, `isDropdownUser()` | `admin/dropdowns` | quotations, invoices, delivery-notes, after-sales |
| `isApprovalRequired()`, `listApprovals()`, `recordApproval()` | `admin/approvals` | internal-requisitions, purchase-orders, stock-transfers |
| `getSettings()`, `today()` | `admin/settings` | most document modules, the overviews, numbers, revenue |

**Lock order.** Rows are locked in one order so two transactions can't deadlock: the document (invoice, GRN, internal
requisition, transfer) first, then its products (`SELECT … FOR UPDATE`, id order), then units (id order) and serial
numbers (advisory locks, sorted). A warranty claim is locked before its invoice.
