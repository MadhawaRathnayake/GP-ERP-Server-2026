# What happens automatically

Things that run without anyone calling them. If something "just works", it's probably here.

## At server start

| What | Where | Effect |
|---|---|---|
| Environment check | `src/config/env.ts` | Every variable is validated; a missing or wrong one stops the server with a message |
| Database connection | `src/platform/core/connections.plugin.ts` | Required: the server doesn't start without Postgres |
| Redis connection | same | Optional: the server starts without it and keeps retrying |
| Permission sync | `src/platform/security/permissions-sync.plugin.ts` | Creates a `Permission` row for every code in `permissions.ts` and updates changed descriptions |
| Routes | `src/app.ts` | Every `src/modules/<area>/<name>/<name>.routes.ts` is mounted at `/api/v1/<name>` (or its `urlPrefix`) |
| API docs | `src/platform/http/swagger.plugin.ts` | `/docs`, except when `APP_ENV=production` |

### Permissions

- A new permission reaches **Super Admin** at once: it's the system role (`Role.isSystem`), which has every permission
  in code, whatever its grant rows say. Every other role gets it only when an admin ticks it in Admin → Roles (an
  admin can tick only what their own role has, and only the Super Admin ticks Settings, Dropdowns, Approvals and Branches).
- Nobody can change the system role or give it to a user (409 `SYSTEM_ROLE`).
- If everyone is locked out anyway, someone with server access runs `npm run admin:restore -- <email>`: it gives that
  user Super Admin and reactivates them. There's no API for it.
- A permission removed from `permissions.ts` stays in the table; it grants nothing and is logged as a warning at
  every start.
- Users get permission changes on their next request; they don't need to sign in again.

## Every day

Started by `src/server.ts` after the server listens (not by `buildApp`, so tests and scripts don't run it): once at
start, then every 24 hours.

| What | Where | Effect |
|---|---|---|
| Old quotations | `src/modules/sales/quotations/quotations.service.expiry.ts` | An **active** quotation whose quotation date is over 3 months ago and that no person changed in 3 months (a change with no user, by the import or a migration, doesn't count) becomes `autoCancelled`, recorded as System Bot (`system@gundapower.com`). Confirmed ones (payment or credit) are never touched: a person invoices or cancels them. Reopening (QUOTATIONS.REOPEN) or any edit sets `modifiedAt`, which gives it another 3 months. Its `quotation_change` trigger tells open clients |

## Product sync with Contentful

`src/modules/master-data/product-sync/`. One way: Contentful → ERP; it never writes to Contentful. Two places in the database:
the Contentful columns on `Product` (`contentfulEntryId`, `brand`, `modelNumber`, `warrantyText`, `forSale`,
`discontinued`, `cmsUpdatedAt`) and `ProductSync`, one row per change found, which is also each product's history from
Contentful. Started by `src/server.ts` (`startProductSync`), not by `buildApp`.

| What | Where | Effect |
|---|---|---|
| Check on start | `product-sync.scheduler.ts` | When the server starts (and Contentful is set up), it checks Contentful once: that catches whatever changed while it was down. Nothing about checks is kept in the database |
| Webhook delay | `product-sync.scheduler.ts` | `GET /product-sync/webhook` (Contentful, with `X-Webhook-Secret`) sets a check one minute ahead, in memory; every further call moves it another minute. When the check finds another one still running (e.g. Check now), it tries again a minute later |
| A check | `product-sync.service.check.ts` → `findChanges` | Reads the entries changed since the newest `Product.cmsUpdatedAt`, reaching back 15 minutes for entries of the same second and CDN delay (every entry when none is set, or with `full`), with both entries of each SKU, and writes a `pending` `ProductSync` row per product that differs, with its warnings, superseding that SKU's older pending row (or superseding it alone when nothing differs any more). A pending row that would sync the same is kept, so its 24 hours keep running; a change for a SKU synced while the check ran is dropped as stale. The cutoff moves only when something is synced, so an edit that changes no synced field is read again by every later check (harmless: it makes no change). Never changes a product; the result goes to the log. An entry unpublished or deleted in Contentful isn't listed by the Delivery API, so it is not noticed: products are retired with the entry's `deleted` field |
| Automatic sync | `product-sync.scheduler.ts` every 10 minutes → `autoSyncDueChanges` (`product-sync.service.sync.ts`) | A pending change nobody synced within 24 hours is synced as System Bot (`system@gundapower.com`), `autoSynced`; one a warning blocks (SKU changed, irregular new SKU) never is. One that fails (e.g. deleting a product that holds stock) keeps `error` and waits for a person |

## Change times of master data

`Product`, `Customer` and `Supplier` have `changedAtMs` (milliseconds since 1970, from the database's clock), set by
the database (`<Table>_set_changed_at`) on every insert and update, whoever writes: the app, a stock movement, a
migration, psql. `GET /customers/sync`, `/suppliers/sync` and `/products/sync` use it to send a client only the rows
changed since its last sync (`since` = the `syncedAt` it got last time, reaching back 2 minutes for transactions that
committed late; `src/platform/http/pagination.ts`). A deleted row is a soft delete (`isDeleted: true`), so it comes in
the sync like any other change and the client drops it.

## Cache invalidation

- Every table has a `<Table>_notify_change` trigger. After any committed write (from the app, SQL, psql or another
  service) Postgres sends the table name on the `db_change` channel.
- `src/platform/cache/db-events.plugin.ts` listens and clears every cached response built from that table.
- GET routes are cached when they declare `config: { cache: ["Table", …] }`. The response header `x-cache` says `HIT`
  or `MISS`.
- Entries also expire after `CACHE_TTL_SECONDS` (default 1 hour) as a safety net.
- If the listener reconnects after losing its connection, it clears the whole cache, since it may have missed changes.
- A table without the trigger is never cleared: cached responses stay stale until the TTL.

## Live updates

Browsers keep stock, the document lists (invoices, quotations, delivery notes, internal requisitions, purchase orders, GRNs) and the master data (customers, suppliers, products) live through one stream, `GET /api/v1/events` (`modules/system/events`), open to
any signed-in user. Each event reaches only the streams whose user has its permission; the stream reloads its user's
permissions at every heartbeat, so a role change applies within 25 s.

| Event | Permission | Source |
|---|---|---|
| `stock` | `PRODUCTS.VIEW` | live stock, below |
| `invoice` `{ id }` | `INVOICES.VIEW` | trigger `Invoice_notify_invoice_change` (migration `20261116090000_invoice_change_events`): after every insert or update of an invoice, its id on channel `invoice_change`, read by `modules/sales/invoices/invoices.events.ts`. Clients reload those rows with `GET /api/v1/invoices/by-ids` (not cached: the event can arrive before the cache is cleared). Postgres drops duplicates within a transaction; a bulk import sends one event per invoice |
| `quotation` `{ id }` | `QUOTATIONS.VIEW` | trigger `Quotation_notify_quotation_change` (migration `20261116100000_quotation_change_events`), the same way as invoices. `GET /api/v1/quotations/by-ids` also returns deleted ones (`isDeleted`), so clients take them out of the list |
| `deliveryNote`, `internalRequisition`, `purchaseOrder`, `goodsReceivedNote` `{ id }` | their screen's `VIEW` | migration `20261116110000_document_change_events`: one function `notify_document_change(channel)` and a trigger per table, the same way as invoices; a GRN delivery announces its GRN (the list row shows the deliveries). Each has `GET /api/v1/<screen>/by-ids` |
| `repairReceivedNote` `{ id }` | `REPAIR_RECEIVED_NOTES.VIEW` | trigger `RepairReceivedNote_notify_repair_received_note_change` (migration `20261206090000_repair_received_notes`), using `notify_document_change`; its items are only written with the note, which is updated too. `GET /api/v1/repair-received-notes/by-ids` |
| `repairInvoice` `{ id }` | `REPAIR_INVOICES.VIEW` | trigger `Invoice_notify_repair_invoice_change` (migration `20261208090100_repair_invoices`), using `notify_document_change`, only for an invoice with a repair. `GET /api/v1/repair-invoices/by-ids`. (`invoice` is sent for it too; `GET /invoices/by-ids` leaves it out) |
| `warrantyInvoice` `{ id }` | `WARRANTY_INVOICES.VIEW` | trigger `Invoice_notify_warranty_invoice_change` (migration `20261209090100_warranty_invoices`), using `notify_document_change`, only for an invoice with a warranty claim. `GET /api/v1/warranty-invoices/by-ids`. (`invoice` is sent for it too; `GET /invoices/by-ids` leaves it out.) Issuing its delivery note also issues the claim and marks the faulty unit `replaced` (`issueWarrantyClaim`, called by `delivery-notes.service.ts`), so a `troubleshoot` event follows |
| `repair` `{ id }` | `REPAIRS.VIEW` | trigger `Repair_notify_repair_change` (migration `20261207130000_repairs`), using `notify_document_change`; its parts and scanned units are only written with the repair, which is updated too. `GET /api/v1/repairs/by-ids` |
| `customer`, `supplier`, `product` `{ id }` (text ids) | their screen's `VIEW` | migration `20261116120000_master_data_change_events`, using `notify_document_change`. `/by-ids` returns deleted rows too. A product's stock-only change (stock and audit columns) sends no `product` event: `stock` covers it |
| `resync` | everyone | after db-events reconnects (notifications sent meanwhile are lost): clients reload `GET /api/v1/stock` and the newest 100 of each live document list |

### Live stock

Two triggers on `Product` (migration `20261105090000_product_stock_version`, last changed by
`20261204190000_stock_transfers`):

- `Product_set_stock_version`: when an UPDATE changes `stockAvailable`, `stockCommitted` or `stockInTransit`, sets
  `stockVersion` to the next value of `stock_version_seq` (one counter for all products). An update that leaves stock
  as it was keeps its version. A new product starts at 0.
- `Product_notify_stock_change`: after a version change, sends the product's stock as JSON on channel `stock_change`:
  an item of `GET /api/v1/stock` (id, the three figures, `stockOnHand` per warehouse with on hand and reserved read from
  `StockLevel`, and
  `stockVersion`). Every stock movement changes at least one of the product's figures and writes `StockLevel` first
  (`move()` in `modules/warehouse/stock/stock.service.ts`), so on hand is current when it is read. Postgres delivers it when the
  transaction commits; a rollback sends nothing.

Then, on every server instance:

- `db-events.plugin.ts` LISTENs on `stock_change` too (`listenTo`, same connection as the cache) and emits it.
- `modules/warehouse/stock/stock.events.ts` validates the payload; `modules/system/events` sends it as an `event: stock` to every open
  `GET /api/v1/events` stream whose user has `PRODUCTS.VIEW`. An invalid payload is logged and dropped.
- After db-events reconnects, every stream gets `event: resync`: notifications sent while it was disconnected are lost,
  so clients reload `GET /api/v1/stock`.
- Each stream sends a `: ping` comment every 25 s (keeps proxies from dropping it) and first re-checks the session and
  reloads the user's permissions, without extending the session. Signed out or deactivated → the stream ends within
  25 s; a removed permission stops that permission's events. A failing check (database down) also ends it; the browser
  reconnects through the normal access check.
- On shutdown (`preClose`) every stream is ended, so the server doesn't wait for them.

## Document numbers

Numbers that restart every month or count per branch come from the `NumberSequence` table (migration
`20261109120000_number_sequence`); since `20261204150000_document_numbers` every new document number does. The old
Postgres sequences (`quotation_number_seq`, …) remain only for the old-data import scripts.

- `next_sequence_value(code, period, branch)` returns the next value of one sequence, starting at 1. `code` names it
  (`IN`, `IN.draft`, `QT`, …); `period` (`26DEC`) and `branch` (the branch code, `01`) give each month and branch
  its own count, `''` when a sequence doesn't use one. A new month or branch gets its row on first use: no cron job.
- The upsert locks the row until the transaction commits, so two documents never get the same number; call it in the
  transaction that saves the document, and a rollback gives the value back.
- `next_document_number(type, day, branchId, isDraft)` builds every document's number from it: `IN26DEC01000001`,
  drafts `IN26DEC01000003-draft`. Services call it through `nextDocumentNumber()` (`modules/system/numbers`), with today in the
  company timezone and the document's branch. Old numbers (`GPQ-0000001`, `26NOV_GP01_14`, …) stay as they were.
- Never lower a value or delete a row: the next number would be one an existing document already has.

## Sessions

- Signing in sets an httpOnly cookie (`SESSION_COOKIE_NAME`, default `sid`) holding a random id. The database stores
  only its SHA-256 hash, so a leaked row can't be used to sign in.
- Sessions expire after `SESSION_TTL_SECONDS` (default 8 hours) **without activity**: each use pushes the expiry
  forward.
- Expired session rows are deleted at the next sign-in by anyone.
- Deleting a user ends all their sessions at once.

## When Redis is down

Nothing breaks; it's only slower.

- Cached routes load from the database.
- Sessions are read from the `Session` table, so nobody is signed out.
- Warnings appear in the log (`redis unavailable`, `cache read failed`).
- To clear the cache by hand afterwards: `redis-cli INCR "cache:ver:*"`.

## On every request

- `src/platform/security/auth.plugin.ts` checks the session (401 without one) and the route's `permission` (403
  without it), before any cached response is served.
- Request bodies, queries and params are validated by the route's zod schema (400 `VALIDATION_ERROR`), and unknown
  keys are dropped.
- Responses are shaped by the response schema: columns it doesn't list are never sent.
- Every error becomes `{ error: { code, message, details?, requestId } }`, and the response has an `x-request-id`
  header to find it in the log.
