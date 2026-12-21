# GP ERP Server

Fastify 5 · Prisma 7 · PostgreSQL · Redis · TypeScript (strict) · zod

## Quick start

```bash
npm install
cp .env.example .env          # set DATABASE_URL, REDIS_URL, SEED_ADMIN_EMAIL/PASSWORD
npm run db:install            # new, empty database: every table, function and trigger + Main Branch, Main/Replacement warehouses
npm run db:seed               # Super Admin (the system role: every permission) + first admin user
npm run dev                   # http://localhost:3000  ·  docs at /docs
```

A database that already exists gets new migrations with `npm run db:deploy` (also after `db:install`).
`npm run db:migrate` is only for writing a new migration.

| Script | What it does |
| --- | --- |
| `npm run dev` | Watch mode with the debugger on port 9229 |
| `npm run build` / `npm start` | Compile to `dist/` / run compiled build |
| `npm test` | Unit tests (no DB/Redis needed) |
| `npm run test:int` | Integration tests against the DB/Redis in `.env` |
| `npm run lint` / `npm run typecheck` | ESLint / tsc |
| `npm run db:migrate [-- --name x]` | Create + apply a migration from `schema.prisma`, add cache triggers, regenerate client |
| `npm run db:deploy` | Apply migrations in production (no prompts) |
| `npm run db:studio` | Browse data |
| `npm run admin:restore -- <email>` | Recovery: give that user Super Admin and reactivate them (server access only; no API) |

## Folder map

The areas, the fixed file names and the rules between modules are in **[src/modules/README.md](src/modules/README.md)**;
the Actor, live updates and what is not built yet in **[AGENTS.md](AGENTS.md)**. In short:

```
src/
├─ server.ts                entry point (starts the HTTP server)
├─ app.ts                   app setup: platform plugins in order, then every module under /api/v1
├─ config/env.ts            .env validated with zod (server refuses to start on bad config)
├─ platform/                HOW the app works — configure it per route, rarely edit it
│  ├─ core/                 db.ts (Prisma) · redis.ts · logger.ts · connections.plugin.ts
│  ├─ cache/                cache.ts (remember) · route-cache.plugin.ts (config.cache) · db-events.plugin.ts (NOTIFY → invalidate, listenTo)
│  ├─ http/                 api-version.ts · errors.ts · pagination.ts · fields.ts (money, bigintNumber, idParams)
│  │                        event-stream.ts (server-sent events) · error-handler.plugin.ts · swagger.plugin.ts (/docs)
│  └─ security/             permissions.ts (every permission code — the source of truth) · permission-table.ts
│                           current-user.ts · sessions.ts · password.ts
│                           auth.plugin.ts (401/403, req.user) · permissions-sync.plugin.ts
├─ modules/<area>/<name>/   WHAT the app does — one folder per feature, grouped by area → mounted at /api/v1/<name>
│  ├─ <name>.routes.ts      endpoints: schema + config (auth, cache) + call the service
│  ├─ <name>.schema.ts      zod: request/response shapes (validation + types + docs)
│  ├─ <name>.service.ts     plain functions: database steps and transactions. Nothing HTTP-related.
│  ├─ <name>.rules.ts       pure business rules, no database (when the module has some)
│  └─ tests/                *.test.ts (unit) · *.int.test.ts (against the real DB)
└─ generated/               Prisma client (generated, never edited)
prisma/   schema.prisma · migrations/ · seed.ts
scripts/  migrate.ts
test/     helpers.ts (startApp, signIn, waitForChange) · app.test.ts (wiring + access matrix)
```

`*.plugin.ts` files hook into every request or into startup; everything else is plain functions.

**Imports:** use an alias for anything outside the module's folder, `./` inside it, and `../` only from a module's `tests/` folder to the module.

```ts
import { db } from "#core/db.js"
import { NotFoundError } from "#http/errors.js"
import { product } from "./products.schema.js"
```

| Alias | Folder |
| --- | --- |
| `#core/*` `#cache/*` `#http/*` `#security/*` | `src/platform/<same name>/` |
| `#config/*` `#modules/*` `#generated/*` | `src/<same name>/` (`#modules/sales/invoices/invoices.service.js`) |
| `#app.js` | `src/app.ts` |
| `#test/*` | `test/` (tests only) |

They're Node's own [subpath imports](https://nodejs.org/api/v1/packages.html#subpath-imports) (`package.json` →
`imports`): no build step, no runtime cost. Run TypeScript entry points with `tsx --conditions=development`; the npm
scripts and `.vscode/launch.json` already do.

## What happens on a request

```
GET /api/v1/customers?q=acme
 1. auth          (security/auth.plugin.ts)     session → Redis, else DB → req.user; 401 / 403
 2. route cache   (cache/route-cache.plugin.ts) Redis hit → respond, x-cache: HIT
 3. validation    zod querystring          400 VALIDATION_ERROR with details
 4. handler       customers.routes.ts → listCustomers() in customers.service.ts → Prisma
 5. serialization zod response schema      Decimal → number, Date → ISO string
 6. route cache   store the response (x-cache: MISS)
 errors at any step → http/error-handler.plugin.ts
```

Every log line for the request carries the same `reqId`, which is also returned as the `x-request-id` header.

## Adding an API (example: customers)

`src/modules/master-data/customers/` and `src/modules/master-data/suppliers/` are the references (paginated list, search, create, edit, soft delete and restore). A new feature touches only these places. For the full walkthrough, backend and frontend with code for every file, see [ADDING-A-FEATURE.md](ADDING-A-FEATURE.md). What the database fills by itself, migrations and other things that are easy to forget: [docs/](docs/README.md).

**1. Model** in `prisma/schema.prisma`. The model name is the table name; don't use `@@map`.
```prisma
// Ids are CUST000001, … (next_customer_id(), hand-written SQL in the migration)
model Customer {
  id          String    @id @default(dbgenerated("next_customer_id()"))
  code        String
  name        String
  // … the other fields; see prisma/schema.prisma
  // Audit columns: last, in this order, on every table (copy them, with the matching relations on User, from Product)
  creator     User?     @relation("CustomerCreatedBy", fields: [createdBy], references: [id], onDelete: SetNull)
  createdBy   String?
  createdAt   DateTime  @default(now()) @db.Timestamptz(3)
  modifier    User?     @relation("CustomerModifiedBy", fields: [modifiedBy], references: [id], onDelete: SetNull)
  modifiedBy  String?
  modifiedAt  DateTime? @db.Timestamptz(3)
  isDeleted    Boolean   @default(false)
}
```
Then create the migration. A prefixed id needs its `next_<table>_id()` function written by hand at the top, and a table changed after it has data needs hand-written SQL: see [ADDING-A-FEATURE.md](ADDING-A-FEATURE.md) 2.2 and [docs/migrations.md](docs/migrations.md). Every table needs its `notify_change` cache trigger.

**2. Schema**: `customers.schema.ts`
```ts
export const customerIdParams = z.object({ id: z.string().regex(/^CUST\d{6,}$/, "Must be a customer id like CUST000001") })
export const customer = z.object({ id: z.string(), code: z.string(), name: z.string(), /* … */ createdBy: z.string().nullable(), createdAt: z.date(), modifiedBy: z.string().nullable(), modifiedAt: z.date().nullable(), isDeleted: z.boolean() })
export const customerPage = pageResult(customer)
export const listCustomersQuery = pageQuery.extend({ q: z.string().trim().min(1).optional(), includeDeleted: z.stringbool().default(false) })
// Request bodies list only what a client may send; zod drops everything else (ids, audit and system-set columns).
```

**3. Service**: `customers.service.ts`. Plain functions that return Prisma rows as they are.
```ts
export function listCustomers({ q, includeDeleted, ...page }: ListCustomersQuery) {
  const where = { ...(q && { name: { contains: q, mode: "insensitive" as const } }), ...(!includeDeleted && { isDeleted: false }) }
  return paginate(page, (args) => db.customer.findMany({ where, ...args }), () => db.customer.count({ where }))
}
```

**4. Routes**: `customers.routes.ts`. Access control and caching are declared, not coded.
```ts
app.get("/", {
  schema: { querystring: listCustomersQuery, response: { 200: customerPage } },
  config: { permission: "CUSTOMERS.VIEW", cache: ["Customer"] },
}, (req) => listCustomers(req.query))
```

**5. Permission**: give the feature its own group in `src/platform/security/permissions.ts`, e.g. `CUSTOMERS: { VIEW: "View customers" }`. Don't reuse another screen's codes, so it can be granted separately. The `Permission` table row is created automatically at the next boot, and Super Admin (the system role) has it at once; grant it to other roles in the role editor. Add the route to the access matrix in `test/app.test.ts`.

The route is now at `/api/v1/customers`. It's in `/docs`, protected, cached, and cleared on every change to the Customer table. You don't edit `app.ts`, the error handler, any cache wiring or any trigger SQL.

## Access control

Authorization uses **permission codes**: a screen code plus a permission code, written `SCREEN.PERMISSION` (e.g. `PRODUCTS.CREATE`). They're all listed in `src/platform/security/permissions.ts`. Each route names the one it needs:

| Route config | Who can call it |
| --- | --- |
| `config: { public: true }` | anyone (login, logout, health) |
| *(nothing)* | any signed-in user |
| `config: { permission: "PRODUCTS.CREATE" }` | signed-in users who have that permission; everyone else gets 403 |

**Tables:**

| Table | Holds |
| --- | --- |
| `Role` | one row per role; ids are `ROLE0001…` from `next_role_id()` |
| `Permission` | one row per screen code + permission code; ids are `PMSN0001…` from `next_permission_id()` |
| `RolePermission` | what a role grants: `roleId` + `permissionId` only, so removing a grant removes the row |

**Where a user's permissions come from:** every user has exactly one role (`User.roleId` is required), and the role's permissions are the user's permissions. To change what one user can do, move them to another role. A role that still has users can't be deleted.

**The system role (Super Admin, `Role.isSystem = true`):** there is one (`Role_one_system_key`), at the top of the role hierarchy. It has every permission, worked out in code by `roleKeys()` in `security/permission-table.ts`, whatever its grant rows say, so it also gets permissions added later. Nobody can change it or give it to a user (`409 SYSTEM_ROLE`), and only the Super Admin can change the Super Admin's own account (name, email, password; `403 SUPER_ADMIN_USER`). If the Super Admin is locked out, `npm run admin:restore -- <email>` on the server gives that user Super Admin again.

**The role hierarchy** (`src/modules/admin/roles/roles.service.access.ts`): every other role has a managing role (`Role.parentRoleId`). An admin manages the roles below their own role, at any depth, and the users in them: create roles under their own role or below it, edit those roles, and create, edit and deactivate their users (`403 OUTSIDE_BRANCH` otherwise). They never manage their own role, a role above or beside it, or the Super Admin. Everyone with `ROLES.VIEW` / `USERS.VIEW` sees every role and user; responses carry `canManage` for the signed-in user. An admin can give or take away only permissions their own role has, and never the Super-Admin-only groups `SETTINGS`, `DROPDOWNS`, `APPROVALS` and `BRANCHES` (`SUPER_ADMIN_ONLY_SCREENS` in `permissions.ts`; `403 NOT_GRANTABLE`). Taking a permission from a role leaves the roles below it as they are. Only the Super Admin moves a role under another one (`parentRoleId`; `403 PARENT_CHANGE`). Roles directly under Super Admin with no admin of their own are managed by the Super Admin only.

**Keeping the table in sync:** `src/platform/security/permissions.ts` is the source of truth. At boot, `security/permissions-sync.plugin.ts` creates any missing `Permission` rows and refreshes descriptions. Rows for codes that were removed from the file are logged as a warning and grant nothing.

**Frontend:**
- `GET /api/v1/auth/me` returns `permissions: ["PRODUCTS.VIEW", …]`. Show a screen when the user has `<SCREEN>.VIEW`, and a button when they have the matching code.
- `GET /api/v1/auth/me` also returns `isSuperAdmin` and the user's `branch` (`{ id, code, name }`).
- `GET /api/v1/permissions` lists every code with its description and `superAdminOnly`, for the role editor's checkboxes.

**Sessions** (`platform/security/sessions.ts`):
- `POST /api/v1/auth/login { email, password }` sets an `httpOnly` cookie holding a random 256-bit session id.
- The `Session` table is the source of truth. Rows are keyed by the SHA-256 of the id, so a leaked row can't be used to sign in. `expiresAt` slides with activity (`SESSION_TTL_SECONDS`), and expired rows are deleted on the next sign-in.
- Redis keeps a copy of each session for up to 15 minutes and is read first; when the copy is missing, the table is read and the copy refreshed. If Redis is down, the table answers, so nobody is signed out by an outage.
- A session ended while Redis was unreachable can still be served from its stale copy for those 15 minutes at most.
- `POST /api/v1/auth/logout` ends the current session.

**Each request:**
- The auth hook loads the user and their role's permissions through `getCurrentUser()` (`platform/security/current-user.ts`). The result is cached in Redis against `User`, `Role`, `Permission`, `RolePermission` and `Branch`.
- Because of that, admin changes apply on the user's next request without them signing in again: a new role, changed grants, or deactivation (which ends the session).
- In handlers, `req.user` is `{ id, name, email, roleId, roleName, branch, isSuperAdmin, permissions }`, and `actorOf(req)` gives `{ id, sessionId, branchId }` for audit fields and a new document's branch (`managerOf(req)` adds the role, for the users and roles rules).

**Users** (`/api/v1/users`): viewing needs `USERS.VIEW`, creating `USERS.CREATE`, editing and deactivating `USERS.EDIT`, each limited to the users in the caller's branch (see the role hierarchy above).
- **Role and branch:** `roleId` and `branchId` are required when creating a user. Responses include `roleName` and
  `branchName`. A user can be put only in a branch that isn't deleted (400). Nobody changes their own branch
  (`403 OWN_ACCOUNT`).

**Branches** (`/api/v1/branches`, [docs/plans/warehouses.md](docs/plans/warehouses.md)): where staff work; every user
belongs to one. Reading them needs only a session (every screen shows branch names); `BRANCHES.VIEW` shows the Admin
card, and creating, renaming and deleting need `BRANCHES.CREATE` / `EDIT` / `DELETE`, which only the Super Admin can
give. The code (`01`, `02`, …) is given by the server, the next after the highest ever given, and never changes: it goes
into every new document number. Names are unique, ignoring case (409). Delete is soft, and only for a branch no user
(deactivated ones included) belongs to and no document was made at (409). The migration creates `01 Main Branch` and
puts every existing user in it.
- **A branch on every document:** quotations, sales orders, invoices, delivery notes, internal requisitions, purchase
  orders and GRNs have a required `branchId`: the branch of the user who made it (`actor.branchId`), set by the server,
  never sent by a client and never changed by an edit. A sales order gets its first document's (the quotation's, or the
  direct invoice's); a delivery note gets the branch of the user who finalized its invoice. Documents can cross branches:
  an invoice made at 02 from a quotation made at 01 keeps 02. List rows and details return `branchId` (the client takes
  the name from `GET /branches`), as do the sales and procurement overview rows. Imported and existing documents are 01.

**Warehouses** (`/api/v1/warehouses`, [docs/plans/warehouses.md](docs/plans/warehouses.md)): where stock physically is.
Not tied to branches or users: any warehouse serves any branch, and a worker picks one only where goods are handled.
Reading them needs only a session; `WAREHOUSES.VIEW` shows the Admin card, and creating, renaming and deleting need
`WAREHOUSES.CREATE` / `EDIT` / `DELETE` (any admin may give them). Names are unique, ignoring case (409). Delete is soft,
with restore (`PATCH { isDeleted: false }`); one that holds stock or units can't be deleted (409). The migration creates
**Main** and **Replacement**; `npm run import:old-replacement-stock -- <dir> [--dry-run|--apply]`
(`scripts/import-old-replacement-stock.ts`, run once by the owner) fills Replacement with the old system's replacement
stock: its `stock` becomes on hand there (`imported` movements), its serials units there; its issued, transferred and in
transit figures aren't imported (the script's header says why). SKUs only the old replacement list had are created from
their Contentful entry, with price and cost 0.

**Stock** (`modules/warehouse/stock`, [docs/plans/warehouses.md](docs/plans/warehouses.md) §3): each product has
`stockAvailable` (what can still be sold), `stockCommitted` (sold on a finalized invoice, not yet issued on its delivery
note) and `stockInTransit` (sent on a stock transfer, not yet received); what is
physically on a shelf is `StockLevel.onHand` per warehouse, and `StockLevel.reserved` what of it is on transfers, not yet
sent (only free stock, on hand − reserved, may leave a warehouse or be reserved). Stock is counted in quantities: a serial unit is a record of one of them, never a stock figure, and its `warehouseId` is only where it was last received or scanned (null once it has left). Finalizing an invoice
commits its stock; issuing the delivery note takes it out of the warehouse (409 `NOT_ENOUGH_STOCK` when the warehouse
doesn't hold it); cancelling a finalized invoice releases the stock, or
returns it into the warehouse it was issued from. GRN deliveries and serials, and stock adjustments, change on hand.
The worker picks the warehouse wherever goods are handled (`warehouseId` in the body, 400 when it doesn't exist or is
deleted): a GRN delivery, a GRN's serials, an invoice scan (recorded as the unit's warehouse; all units of one
invoice come from one warehouse), a delivery note's verifier (the warehouse the goods leave from, refused when it
doesn't hold them; issuing uses it) and a stock adjustment. Every change is a
`StockMovement` with its `kind` (`received`, `committed`, `released`, `issued`, `returned`, `adjusted`, `imported`, and
for transfers `reserved`, `unreserved`, `reservedForInvoice`, `unreservedForInvoice`, `sent`, `transferReceived`,
`receivedForInvoice`) and warehouse; its `balanceAfter` is on hand in that warehouse when it changed, else available
stock, else reserved in the warehouse. `GET /api/v1/stock/check`
(`PRODUCTS.VIEW`) lists every product whose figures don't add up (available = on hand − committed − reserved; in transit = what transfer lines sent and didn't receive; units in a
warehouse ≤ its on hand); it should always be empty. Every product response, `GET /api/v1/stock` and the live `stock`
event carry the same figures: `stockAvailable`, `stockCommitted`, `stockInTransit` and `stockOnHand` (`[{ warehouseId,
onHand, reserved }]`, only warehouses holding some). `GET /api/v1/stock/movements?productId=` (`PRODUCTS.VIEW`, paged, newest
first) lists a product's movements; `GET /api/v1/serial-items?warehouseId=` lists the units in one warehouse, and every
unit carries its `warehouseId`.
- **Ids** are `USER00001`, `USER00002`, … from the `next_user_id()` database function. They widen past `USER99999` rather than truncating. A rolled-back insert leaves a gap.
- **Audit columns:**
  - `createdBy` + `createdAt` are set on create.
  - `modifiedBy` + `modifiedAt` are set on every change and stay null until the first one.
  - Both hold the acting user's id and are never accepted from the client.
  - The first user, created by the seed, is their own creator.
- **Delete is soft.** `DELETE /api/v1/users/:id` sets `isDeleted = true` and ends all of the user's sessions. The row and its history stay.
  Products, categories, customers, suppliers and quotations work the same way: `DELETE /api/v1/<module>/:id` sets `isDeleted = true`, lists hide them unless `?includeDeleted=true`, and `PATCH { isDeleted: false }` restores one. A category that active products still use can't be deleted (409). A product that still holds stock (on hand in any warehouse, or in transit) can't be deleted (`409 PRODUCT_HAS_STOCK`): its stock is adjusted to 0 first.
  Customer ids are `CUST000001…` and supplier ids `SUP00001…`. `GET /api/v1/customers` also takes exact `?city=` and `?district=` filters. A customer's `isActive`, `isDormant`, `lastInvoiceDate` and `totalInvoices` are set by the system from invoices: clients can't send them.
  Product ids are `PROD000001…` and category ids `CAT0001…` (`next_product_id()` / `next_category_id()`). A product holds its current `price` and `cost` and its stock figures (`stockAvailable`, `stockCommitted`, `stockInTransit`; on hand per warehouse in `StockLevel`, see Stock); creating it, or changing price or cost, also records a `PriceMovement` / `CostMovement` (previous → new) in the same transaction. Stock isn't on the product form (a new product starts at 0): it changes through GRNs, invoices and delivery notes, and by hand with `POST /api/v1/products/:id/stock-adjustments { warehouseId, quantity, reason }` (`PRODUCTS.ADJUST_STOCK`; signed quantity for any product, neither on hand there nor available below 0, `409 NOT_ENOUGH_STOCK`; a decrease takes only stock without a serial, `409 SERIALS_NEEDED`). A serial-tracked product also takes `add` (new units: `{ serialNumber, palletNumber?, accessories?: [{ accessoryId, serialNumber }] }`, stock up) or `register` (serials for stock counted without them, stock unchanged, `409 NO_STOCK_WITHOUT_SERIAL` beyond it); new units on a quantity-tracked product are `409 TRACKING_MISMATCH`. Any product takes `remove` (ids of units in stock, stock down; a unit scanned on a draft invoice is refused, `409 SERIAL_ITEMS_PICKED`) ([docs/plans/serial-numbers.md](docs/plans/serial-numbers.md)).
  **Serial numbers** (`/api/v1/serial-items`, `SERIAL_ITEMS.VIEW` / `EDIT`): every unit of a serial-tracked product is a `SerialItem` (in stock, sold, used for a repair (a repair's spare part, on Complete), removed) with its history (`SerialItemMovement`) and its accessories' serials. Serials are stored as typed and are unique across all units and accessory serials, ignoring case (`409 SERIAL_NUMBERS_TAKEN`). `GET /` searches serial, accessory serial and pallet (paged), `GET /:id` is the unit with its invoice and history (both give `pickedOn`, the draft invoice a unit is scanned on), `POST /check { serialNumbers }` says which are new, repeated or already used, `PATCH /:id` corrects a typo (recorded), `GET /stock-check` lists serial products with stock that can go without a serial number (`withoutSerial` = stock not committed − units in stock; negative is data from before the rule), or `?productId=` one product's figures. `trackingType` can change at any time: documents made before keep the type their lines were made with (`trackingType` on invoice lines and repair parts), and units already recorded stay. **Accessories** (`/api/v1/accessories`, `ACCESSORIES.*`, ids `ACC0001`): what can come in a box with its own serial; `GET`/`PUT /api/v1/products/:id/accessories` (`PRODUCTS.VIEW` / `EDIT`) say what comes with each unit of a product and how many. These two use the product's codes, not `ACCESSORIES.*`, on purpose: what comes in the box is part of the product, so whoever may edit the product may change it. Package products are soft-deleted (a packages module comes later).
  **Live stock** (`/api/v1/stock`, needs `PRODUCTS.VIEW`): every stock change gets a new `Product.stockVersion` from the database, and is pushed to open browsers over `GET /api/v1/events` (server-sent events, the app's one live stream; it also sends an event per changed document (invoices, quotations, delivery notes, internal requisitions, purchase orders, GRNs) and per changed customer, supplier or product, so clients keep those lists live and reload changed rows with each screen's `GET /api/v1/<screen>/by-ids`). `GET /api/v1/stock` is the snapshot a client reloads after the stream (re)connects or sends `resync`. Clients keep the value with the higher `stockVersion`, so the order in which responses and events arrive doesn't matter. How it works: [docs/automatic.md](docs/automatic.md#live-updates).
  Quotations (`/api/v1/quotations`) have integer ids, a `quotationNumber` (`QT26DEC01000001`, set by the server, see Document numbers below) and are saved with their lines. A quotation is for a sale only (repairs and warranty claims have their own documents) and needs at least one line. The server works out every amount, copies the product's cost and the VAT rate onto each line, and replaces all the lines when `items` is sent (the old lines stay as deleted rows). The sales manager must be one of the users the `SALES_MANAGER` dropdown offers (`GET /api/v1/quotations/sales-managers`). Only an `active` quotation can be edited or deleted (`409 QUOTATION_NOT_ACTIVE`); its `status` can be set to `active`, `cancelled`, `creditConfirmed` or `paymentConfirmed` at any time until it's `invoiceCreated`, after which nothing can change (`409 QUOTATION_INVOICED`). Plan and details: [docs/screens/quotations.md](docs/screens/quotations.md).
  Invoices (`/api/v1/invoices`) have integer ids and are made as drafts from a payment- or credit-confirmed quotation (`POST /`, `INVOICES.CREATE`), which becomes `invoiceCreated`; `POST /direct` (`INVOICES.CREATE_DIRECT`) makes one without a quotation. They are sales invoices (`type` `sales`); service and warranty invoices are repair and warranty claims' (below) or imported old ones, which these routes list and show read only. The header (customer, sales manager, payment terms, delivery location) is the quotation's; the lines start as the quotation's and keep their own price and cost (`InvoiceItem`), priced like quotation lines. A draft can be edited (`PATCH`, `INVOICES.EDIT`: payment method (required) and details, due date, notes, lines (at least one)). `POST /:id/finalize` (`INVOICES.FINALIZE`) gives the number and commits the stock (no longer available; `StockMovement` rows, reference = the invoice number), which leaves the warehouse when the delivery note is issued; `POST /:id/cancel` (`INVOICES.CANCEL`) makes it available again (finalized only) and gives the quotation its status before; a cancelled draft becomes `cancelled`, a cancelled finalized invoice `cancelledAfterFinalized`. Serials: the warehouse scans a unit for every unit of a serial-tracked line, and optionally for a quantity-tracked one (`POST /:id/serials/scan { code, warehouseId, newSerialProductId? }`, `INVOICES.ADD_SERIALS`: a unit in stock, all of an invoice's scanned in one warehouse; a serial, an accessory serial or a pallet number; a code the system doesn't know is `404 SERIAL_NOT_FOUND`, and registered as a new unit when `newSerialProductId` names the line's product, only while that product has stock without a serial, `409 NO_STOCK_WITHOUT_SERIAL`; the result says `isNew`; `DELETE /:id/serials/:serialItemId` takes one off); a scanned unit is reserved for the draft, and the detail lists them as `serialPicks`. Finalizing needs every unit of the serial-tracked lines scanned (`409 SERIALS_MISSING`; each line keeps the `trackingType` it was made with), sells every scanned unit, and refuses goods going unscanned beyond the stock without a serial number (`409 SERIALS_NEEDED`, docs/plans/serial-numbers.md §C); cancelling gives them back. A serial-tracked product can be on one line only. Invoices imported from the old system (`scripts/import-old-invoices.ts`) have `isImported`: read only, and cancelling one is `409 INVOICE_IMPORTED` (its stock and units are as the old system left them). A warranty claim's invoice links the item it is about: `oldInvoiceId` (a finalized invoice) and `oldSerialItemId` (a unit), with the numbers copied into `oldInvoiceNumber` / `oldSerialNumber`; imported old invoices have the old-system numbers with no link. Each line keeps its product's `warrantyMonths`; finalizing sets `warrantyEndsAt` (warranty starts on the invoice), also on the delivery note's detail. Nothing can be invoiced beyond the available stock (`409 INSUFFICIENT_STOCK`), and a quotation has at most one invoice that isn't cancelled (`409 INVOICE_EXISTS`). Finalizing also makes its draft delivery note, and cancelling cancels it. Delivery notes imported from the old system (`scripts/import-old-delivery-notes.ts`) have `isImported` and its typed verifier and issuer names (`oldItemVerifierName`, `oldItemIssuerName`), linked to users only where one has that name, so an imported issued note can have no verifier or issuer user. A draft is numbered `IN26DEC01000003-draft` and gets its final number `IN26DEC01000014` on finalize, in the invoice's branch whoever finalizes it; its delivery note is `DN26DEC01000004-draft` until issued, then `DN26DEC01000002` (an older note keeps its `GPDN-` number). **Document numbers** (`modules/system/numbers`, `docs/automatic.md`): every new document is numbered `TT YY MON BB NNNNNN`, the type (`QT`, `SO`, `IN`, `DN`, `IR`, `PO`, `GR`, `ST`, `RN`), year and month (today in the company timezone), the document's branch code and a six-digit counter per type, branch and month (drafts count on their own). Documents made before keep their numbers (`GPQ-0000001`, `26NOV_GP01_14`, `GPDN-1`, `GPIR-0001`, …).
  **Sales orders** (`/api/v1/sales-orders`, `SALES_OVERVIEW.VIEW`, read only): a `SalesOrder` (`orderNumber` `SO26DEC01000001`, set by the server) is one sale from its first document to its last. Creating a quotation, or a direct invoice, makes its order in the same transaction; an invoice made from a quotation joins the quotation's order (`Quotation.salesOrderId` unique, `Invoice.salesOrderId`, at most one invoice per order that isn't cancelled). The order stores only its number: `GET /` (paged; `q`, `sort` = `order` | `quotation` | `invoice` | `deliveryNote`, `show` = `all` | `invoiced` | `delivery`, `branch` = a branch id: only the orders whose first document was made there; the client sends the user's own branch unless they pick All branches) and `GET /:id` work out each order's current documents, amount, `stage` and `steps` from the documents on every read (`sales-overview.rules.lifecycle.ts`). `q` matches any part of any of the order's document numbers, the customer, the sales manager or the cheque/bank details, and also a day, a month or an amount (`sales-overview.rules.search.ts`); the search, sort and filter are one SQL query that returns a page of ids (`sales-overview.service.query.ts`, served by the trigram indexes of `20261123090100_overview_search_indexes`), then Prisma loads those orders. An order whose quotation is deleted is left out.

  Internal requisitions (`/api/v1/internal-requisitions`) have integer ids and an `internalRequisitionNumber` (`IR26DEC01000001`, set by the server). One is a request to buy products (one line each, quantity ≥ 1) from one supplier, with an optional `eta` and `isInternational`; each line keeps the product's available stock as it was when it was saved (`stockInHand`). It doesn't move stock. Saving (`POST /`, `PATCH /:id`) makes it `pending`, or `approved` with an automatic decision when Admin → Approvals turns approval off; `POST /:id/approve` and `POST /:id/reject { reason }` decide a pending one (see Approvals). Pending and rejected IRs can be edited (`409 INTERNAL_REQUISITION_NOT_EDITABLE` otherwise), and editing a rejected one submits it again. `POST /:id/cancel { reason }` makes an approved IR `cancelledAfterApproved` and any other `cancelled`. Permissions: `INTERNAL_REQUISITIONS.VIEW`, `CREATE`, `EDIT`, `APPROVE`, `REJECT`, `CANCEL`. Cancelling an IR cancels its purchase order (`409 PURCHASE_ORDER_NOT_CANCELLABLE` once that is completed); the detail returns `purchaseOrder { id, purchaseOrderNumber, status }` (local IRs). Cancelling is refused once goods have been received, i.e. the order has a GRN (`409 GOODS_ALREADY_RECEIVED`).

  Purchase orders (`/api/v1/purchase-orders`) have integer ids and a `purchaseOrderNumber` (`PO26DEC01000001`, set by the server). One is made per local (not international) IR: `POST / { internalRequisitionId, supplierId, purchaseOrderDate?, comments, remarks, items }`, where the items are the IR's products (repriced, discounted, other quantities or fewer, never others; `unitPrice` > 0). A pending IR is approved in the same transaction ("Approve & create purchase order"), which also needs `INTERNAL_REQUISITIONS.APPROVE`; an approved IR without a PO can be ordered too; anything else is `409 PURCHASE_ORDER_SOURCE`. `purchaseOrderDate` defaults to today. Amounts and totals are worked out by the server with the VAT rate from the settings, as on quotations. Saving makes it `pending`, or `approved` when Admin → Approvals turns approval off; `POST /:id/approve` and `POST /:id/reject { reason }` decide a pending one. Pending and rejected POs can be edited (`PATCH /:id`, `409 PURCHASE_ORDER_NOT_EDITABLE` otherwise), and editing a rejected one submits it again. `POST /:id/cancel { reason }` makes an approved PO `cancelledAfterApproved` and a pending or rejected one `cancelled`, and cancels its IR with the same reason; once goods have been received (the order has a GRN) it's `409 GOODS_ALREADY_RECEIVED`. An approved PO becomes `completed` when its GRN has received every line in full. It doesn't move stock. Permissions: `PURCHASE_ORDERS.VIEW`, `CREATE`, `EDIT`, `APPROVE`, `REJECT`, `CANCEL`.

  Goods received notes (`/api/v1/goods-received-notes`) have integer ids and a `grnNumber` (`GR26DEC01000001`, set by the server). One per order (a local IR's approved purchase order, or an approved international IR, which has no PO), holding every order line, received in batches with no approval. `POST / { internalRequisitionId, receivedDate?, supplierInvoiceNumber?, remarks?, items: [{ productId, quantity, remarks? }] }` records the order's first delivery and makes its GRN; `POST /:id/deliveries` (same body without `internalRequisitionId`) records a later one. A line's quantity is 0 or more, at most what is still outstanding (`409 GOODS_RECEIVED_NOTE_QUANTITY`); anything else is `409 GOODS_RECEIVED_NOTE_SOURCE`. `receivedDate` defaults to today. Saving a delivery puts every product in stock at once (`StockMovement`, reference = the GRN number) and completes the PO once everything has arrived. Serial numbers are optional and can be added at any time, also once the GRN is finished: `POST /:id/serials { productId, units }` (`GOODS_RECEIVED_NOTES.ADD_SERIALS`) records units for goods already in stock, each on the oldest delivery still missing serials (`409 GOODS_RECEIVED_NOTE_SERIALS` for too many or a counted line). The status is worked out by the server: `partiallyCompleted` while something is to come, else `finalizedWithoutSerials` while a serial line misses serials, else `completed`. A saved delivery is final (corrections: stock adjustments). Deliveries imported from the old system (`scripts/import-old-supply.ts`) have `isImported`: their goods were put in stock there, so `serialsMissing` and the status leave them out. `GET /orders/:internalRequisitionId` returns the order's lines with ordered, received and outstanding quantities, its GRN, and `blockedReason` (why a delivery can't be recorded now). Permissions: `GOODS_RECEIVED_NOTES.VIEW`, `CREATE` (create and record deliveries), `ADD_SERIALS`. Plan: [docs/plans/serial-numbers.md](docs/plans/serial-numbers.md) §3.10 (it replaces [docs/plans/supply.md](docs/plans/supply.md) §8).
  Stock transfers (`/api/v1/stock-transfers`, docs/plans/warehouses.md §5.4) have integer ids and a `stockTransferNumber` (`ST26DEC01000001`). One moves stock from `fromWarehouseId` to `toWarehouseId` (different). `POST / { fromWarehouseId, toWarehouseId, remarks?, items: [{ productId, quantity, invoiceId? }] }` reserves every line in the source at once (`409 NOT_ENOUGH_STOCK` unless available and the source's free stock cover it) and saves it `pending`, or `approved` when Admin → Approvals turns approval off; `POST /:id/approve`, `POST /:id/reject { reason }` (gives the reservation back). Pending and rejected transfers can be edited (`PATCH`, the reservation follows; editing a rejected one resubmits it). `POST /:id/shipments { remarks?, items: [{ stockTransferItemId, quantity }] }` sends goods (out of the source, in transit; status `inTransit`), `POST /:id/receipts` (same body) takes them in at the destination; `completed` once every line is fully sent and received. Transfers move quantities only, serial products too: no serial numbers are sent or received. `POST /:id/cancel { reason }` only before anything is sent. A line with `invoiceId` moves that finalized invoice's committed stock (delivery note not issued): it stays committed the whole way, the delivery note can't be verified or issued until it has been received (`409 INVOICE_STOCK_ON_TRANSFER`), and cancelling the invoice releases only what is still committed (the rest becomes available when the transfer gives it back or receives it). Permissions: `STOCK_TRANSFERS.VIEW`, `CREATE`, `EDIT`, `DELETE` (cancel), `APPROVE`, `REJECT`, `SEND`, `RECEIVE`. Live: the `stockTransfer` event.
  Repair received notes (`/api/v1/repair-received-notes`, docs/plans/after-sales.md step 1) have integer ids and a `repairReceivedNoteNumber` (`RN26DEC01000001`): an item a customer brings in for repair (the old RRN). `POST / { isNonGp?, customerId? | customerName, customerPhone, customerAddress?, customerEmail?, receivedAt?, oldInvoiceId?, receivedById, initialObservations?, items: [{ productId?, model?, category?, serialNumber?, accessoriesReceived? }] }` saves it `received`. A GP item has a picked `customerId` (and may have the finalized `oldInvoiceId` it was sold on, number copied into `oldInvoiceNumber`); a non-GP item (`isNonGp`) has the customer typed, at least name and phone, and no invoice (`customerProblems` in `repair-received-notes.rules.ts`, and CHECK `RepairReceivedNote_customer_check`). `receivedById` must be in the `TECHNICIAN` dropdown (`GET /technicians`); `receivedAt` defaults to now, never in the future. An item's serial (or an accessory's) that the system knows links its unit (`serialItemId`) and sets its product, whose title and category are copied into `model` and `category`; a unit can be on one open note at a time (`409 ITEM_ALREADY_IN_REPAIR`). `GET /serial-lookup?serialNumber=` returns the unit with the invoice, customer and warranty end it was sold with, for the form. `PATCH /:id` while received; `POST /:id/confirm` (Confirm Repair → `repairConfirmed`). The note is the head of its repair job (plan D20): its status follows its repair (`repairCreated`, `repairCompleted`), `POST /:id/cancel { reason }` cancels the whole job at any step (the repair too: a completed repair's used parts come back on hand, then every held part is given back and its units freed), and `POST /:id/reopen { reason }` brings a cancelled job back to the step it was cancelled at (a repair comes back in progress, its parts held again, its units to scan again); anything else `409 REPAIR_RECEIVED_NOTE_STATUS`. Every step goes into the job's history (`RepairJobEvent`, `events` on the note and the repair). List: `since` window (plus every open note), `q` over the number, customer, and items' model and serial. Permissions: `REPAIR_RECEIVED_NOTES.VIEW`, `CREATE`, `EDIT`, `CONFIRM`, `CANCEL`, `REOPEN`. Live: the `repairReceivedNote` event.

  Repairs (`/api/v1/repairs`, plan step 3, D19–D21) have integer ids and a `repairNumber` (`RP26DEC01000001`): the old GPR. `POST / { repairReceivedNoteId, reportDate?, technicianId, errorDescription?, repairTypes?, serviceCharge?, parts?: [{ productId, warehouseId, quantity }] }` makes the repair of a note confirmed for repair (at most one per note, ever: `409 REPAIR_EXISTS`); the note becomes `repairCreated`. Parts are held at once (`committed`: still on hand, no longer available; `409 NOT_ENOUGH_STOCK` when the warehouse hasn't that many free). `PATCH /:id` while in progress (`parts` replaces them: increases held, decreases given back, units that no longer fit taken off). A part's units are scanned with `POST /:id/serials { code, newSerialProductId? }` (every unit of a serial-tracked part, optionally a quantity-tracked one's; held for the repair, still in stock; refused with the reason; a new serial as on invoices, `isNew`) and taken off with `DELETE /:id/serials/:serialItemId`; stock adjustments and transfers refuse a held unit (`409 SERIAL_ITEMS_HELD_FOR_REPAIR`), an invoice scan refuses it with the reason, and a repair refuses one scanned on an invoice. `POST /:id/complete` needs the service charge (400) and every unit (`409 SERIALS_MISSING`): the parts are issued from their warehouses, units become `usedForRepair`, the note `repairCompleted`. `POST /:id/reopen { reason }`: a completed repair back in progress, its parts back on hand and held (stock movement `unissued`), its units back in stock. Wrong status: `409 REPAIR_STATUS`. Rules in `repairs.rules.ts`, stock and units in `repairs.service.parts.ts`. Permissions: `REPAIRS.VIEW`, `CREATE`, `EDIT`, `COMPLETE`, `REOPEN`. Live: the `repair` event. The detail lists its `invoices`; while one isn't cancelled, Reopen and cancelling the job are `409 REPAIR_INVOICED` (cancel the invoice first).

  Repair invoices (`/api/v1/repair-invoices`, plan step 5, D22) are `Invoice` rows of type `service` with `repairId`, numbered like every invoice (`IN…-draft`, then `IN…`), with no quotation and no sales order (so not in the Sales overview; `salesManagerId` is who made it). `POST / { repairId, customerId?, paymentMethod, paymentDetails?, dueDate?, notes?, serviceCharge?, prices?: [{ productId, unitPrice }] }` makes the draft of a completed repair (`409 REPAIR_STATUS`; one that isn't cancelled per repair: `409 REPAIR_INVOICE_EXISTS`): one line per spare part with its quantity, priced from the product unless `prices` says otherwise, no discounts, plus the repair's service charge unless `serviceCharge` is sent, each with VAT; totals are the lines' plus the charge's, rounded as before (`repairInvoiceTotals` in `repair-invoices.rules.ts`). The customer is the note's unless sent (a non-GP note has none: 400); the due date today. `PATCH /:id` while a draft (a part whose price isn't sent keeps its own). `POST /:id/confirm-payment` (a method other than Credit) or `/confirm-credit` (method Credit) confirms a draft, `/undo-confirmation` takes it back to draft (`409 REPAIR_INVOICE_STATUS`, `CONFIRMATION_MISMATCH`). `POST /:id/finalize`, once confirmed, numbers it and starts each part's warranty; the repair and its note become `issued`. `POST /:id/cancel { reason }`: a draft or confirmed one → `cancelled`, a finalized one → `cancelledAfterFinalized` and the job back to `completed` / `repairCompleted`. It moves no stock (the parts left on Complete), has no delivery note or serial scans; every step is in the job's history (`invoiceCreated`, `paymentConfirmed`, `creditConfirmed`, `confirmationUndone`, `issued`, `invoiceCancelled`). `GET /invoices…` leaves repair invoices out, their actions refuse one (`409 REPAIR_INVOICE`), `GET /invoices/find` skips them and none can be an `oldInvoiceId` link. Permissions: `REPAIR_INVOICES.VIEW`, `CREATE`, `EDIT`, `CONFIRM_PAYMENT`, `CONFIRM_CREDIT`, `UNDO_CONFIRMATION`, `FINALIZE`, `CANCEL`. Live: the `repairInvoice` event.

  Warranty invoices (`/api/v1/warranty-invoices`, plan step 9, D5, D24, D26): every warranty claim is issued on one, even a free one. `Invoice` rows of type `warranty` with `warrantyClaimId` (the Troubleshoot), numbered like every invoice, no quotation and no sales order. `POST / { troubleshootId, customerId?, paymentMethod?, paymentDetails?, dueDate?, notes?, fee?, addVat?, lines: [{ productId, quantity, warranty: { choice, months?, reason? } }], faultyUnitReceived?, letterReceived? }` makes the draft of a claim confirmed for replacement, emailed or not (D28; `409 TROUBLESHOOT_STATUS`; one that isn't cancelled per claim: `409 WARRANTY_INVOICE_EXISTS`): the replacement lines at 0.00 with the warranty each unit gets (`rest` of the faulty unit's, `full` (the product's months), `other` months, `none`; reasons for the last two; `lineWarranty` in `warranty-invoices.rules.ts`), and the claim's fee unless `fee` is sent, VAT added at the settings' rate unless `addVat` is false (`warrantyInvoiceTotals`); another fee or no VAT needs `WARRANTY_INVOICES.CHANGE_FEE` (`changesFee`). A GP claim's customer is the claim's; a non-GP claim needs `customerId`. `PATCH /:id` while a draft. The units are scanned with `POST /:id/serials/scan` and taken off with `DELETE /:id/serials/:serialItemId` (as on sales invoices, `invoices.service.serials.ts`). A 0.00 invoice is finalized from its draft; one with a fee is confirmed first (`/confirm-payment`, `/confirm-credit`, `/undo-confirmation`, with a payment method; `409 CONFIRMATION_MISMATCH`). `POST /:id/finalize` sells and commits the units (`finalizeStock`, shared with sales invoices), sets each line's warranty end (`409 WARRANTY_CHOICE` when the rest has run out meanwhile), makes the delivery note and makes the claim `invoiced`; issuing that note makes it `issued` and the faulty unit `replaced` (a replaced unit can't be claimed again: `409 UNIT_REPLACED`). `POST /:id/cancel { reason }`: a draft or confirmed one → `cancelled`; a finalized one → `cancelledAfterFinalized` (Reverse issue: stock and units come back through `cancelStock`, the note is cancelled, the faulty unit is `sold` again, the claim back to `emailSent`, or `replacementConfirmed` if never emailed; needs `WARRANTY_INVOICES.REVERSE_ISSUE` too). While a claim has an invoice that isn't cancelled, its Edit, Set fee and Cancel are refused (`409 CLAIM_INVOICED`). Every step is in the claim's history. `GET /invoices…` lists leave them out, and `GET /invoices/:id` and the actions refuse one (`409 WARRANTY_INVOICE`, as `409 REPAIR_INVOICE` for a repair invoice, so a link that knows only the id can open the right page); `GET /invoices/find` finds them (`salesOrder` null, `warrantyClaim` set), so a replacement unit's purchase can be found. `GET /troubleshoots/:id` also gives `faultyWarrantyEndsAt` and `oldInvoiceFinalizedAt` (what the rest choice is measured against, the same function), and a delivery note's `invoice.warrantyClaimId` says its invoice is a claim's. Permissions: `WARRANTY_INVOICES.VIEW`, `CREATE`, `EDIT`, `ADD_SERIALS`, `CONFIRM_PAYMENT`, `CONFIRM_CREDIT`, `UNDO_CONFIRMATION`, `FINALIZE`, `CANCEL`, and the guards `CHANGE_FEE`, `REVERSE_ISSUE`. Live: the `warrantyInvoice` event.

  The replacement email (`POST /api/v1/troubleshoots/:id/send-email`, D23, D28) is optional: sent any time from Confirm Replacement on, once; again only with `TROUBLESHOOTS.RESEND_EMAIL`. Sent while the claim waits for its invoice it makes it `emailSent`; sent later, the status stays.

  After-sales guards (D27) are permission keys checked inside the service, since they depend on what is changed: the route passes `req.user.permissions` to the service, which throws `ForbiddenError(key, message)` (403, `details.permission`). `REPAIRS.NO_CHARGE` (a non-GP repair's charge set to 0), `REPAIR_INVOICES.CHANGE_PRICES`, `WARRANTY_INVOICES.CHANGE_FEE`, `REPAIR_RECEIVED_NOTES.CANCEL_COMPLETED` (cancelling a job whose repair is completed), `WARRANTY_INVOICES.REVERSE_ISSUE`, `TROUBLESHOOTS.RESEND_EMAIL`. Migration `20261209150000_after_sales_guards` granted each to the roles that had the related key; an admin switches a guard on by unticking it.

  Finding the invoice an item was sold on (`GET /api/v1/invoices/find`, `invoices.service.find.ts`, after-sales plan D15): finalized invoices of a sale only (not repair invoices), newest first, matching **every** detail given: `reference` (exactly a unit's, accessory's or pallet's serial, or an invoice, quotation, delivery note or sales order number, any case), `number` (part of any of those), `customer` (part of the name or code, or a phone in any format: `0771234567`, `+94 77 123 4567` and `771234567` all match), `product` (part of a name or SKU), `from` / `to` (finalized days, company timezone), `amount` (the invoice total). Up to `limit` (20, at most 50) invoices and the `total` matching, each with its customer, sales order, quotation, delivery note and lines; a line has its warranty end, how many units were sold and matched, and at most 10 units (the matched first). Allowed with `INVOICES.VIEW` or a screen that takes items back (`FIND_INVOICE_PERMISSIONS`: `REPAIR_RECEIVED_NOTES.CREATE`, `.EDIT`); checked in the handler, so the route isn't cached.

  **Procurement orders** (`/api/v1/procurement-orders`, `PURCHASE_OVERVIEW.VIEW`, read only): the purchase overview. An order is an internal requisition with its purchase order and GRN, so its id and number are the IR's and no table is added. `GET /` (paged; `q`, `sort` = `requisition` | `purchaseOrder` | `receipt`, `show` = `all` | `ordered` | `received`, `branch` = a branch id: only the orders whose requisition was made there) and `GET /:id` return each order's supplier (the PO's, else the IR's), PO, GRN, supplier invoice numbers, ordered / received / outstanding quantities, `stage` and `steps` (`purchase-overview.rules.lifecycle.ts`; approval dates from the `Approval` rows, read for a whole page in one query). Search, sort and filter work as on sales orders.
  Product images go straight from the browser to Cloudflare R2: `POST /api/v1/products/image-upload-url { contentType }` returns a 5-minute signed `uploadUrl` (PUT the file there with the same `Content-Type`) and the `publicUrl` to save as `imageUrl`. The bucket needs a CORS rule allowing `PUT` from the frontend origin (`R2_*` in `.env.example`).
  - Deleted users can't sign in and are hidden from `GET /api/v1/users` unless you pass `?includeDeleted=true`.
  - `PATCH { isDeleted: false }` restores a user.
  - A deleted user's email stays taken.
- **Passwords:** `PATCH /api/v1/users/:id` with `password` replaces it and signs the user out everywhere else. An admin changing their own password stays signed in.
- **Own account:** every user with `USERS.EDIT` can change their own name, email and password, but not their own role or status (`403 OWN_ACCOUNT`), so nobody can promote, lock out or deactivate themselves.

**Roles** (`/api/v1/roles`): viewing needs `ROLES.VIEW`, creating `ROLES.CREATE`, editing `ROLES.EDIT`, limited by the role hierarchy above. Responses include `isSystem`, `parentRoleId` and `canManage`.

**Secrets:** passwords are hashed with scrypt (`platform/security/password.ts`). `passwordHash` is never loaded unless a query asks for it: `omit` in `platform/core/db.ts`.

**Frontend cookies:** axios needs `withCredentials: true`, and the API's `CORS_ORIGIN` must list the frontend's origin.

## Caching

**Default: put the cache on the route.** `config: { cache: ["Customer"] }` lists every table the response is built from. A write to any of those tables drops the cached responses.
  - Use `{ tables: [...], perUser: true }` when the response depends on who is asking.
  - Use `ttl` to override the default lifetime.

**Outside a route**, wrap the read in `cache.remember({ tables: ["Setting"], key: "settings" }, () => db...)`. It stores JSON, so return JSON-safe values. See `getSettings()` and `getCurrentUser()` for examples.

**How invalidation works:**
- Every table has a `notify_change` trigger, and `npm run db:migrate` adds it to new tables.
- After each committed write, the trigger sends the table name. That covers writes from Prisma, raw SQL, psql or another service.
- `cache/db-events.plugin.ts` receives it and bumps that table's cache version. Old entries become unreachable at once and expire through their TTL.

**Safety nets:**
- If Redis is down, reads go to the database. The server also starts without Redis and reconnects when it's back.
- If the listener connection drops, it reconnects and clears the whole cache.
- `CACHE_TTL_SECONDS` caps how long anything is cached.

**Never use `prisma db push`**: `npm run db:migrate` adds the triggers, and a hand-written migration that creates or recreates a table must add its trigger itself.

## Errors

- Throw, don't format: `throw new NotFoundError("Customer", id)`, `ConflictError`, `BadRequestError`, or any `AppError`.
- Errors specific to one feature go in that feature's folder, e.g. `SystemRoleError` in `roles/roles.errors.ts` and `SelfLockoutError` in `users/users.errors.ts`.
- Prisma errors are already mapped: duplicate value P2002 → 409, missing record P2025 → 404, foreign key P2003 → 409.
- If a handler returns data that doesn't match its response schema, the client gets a 500 and the exact mismatch is in the log.

## Business settings

- A single `Setting` row holds currency, country, timezone and the VAT rate (`vatRate`, a percent), created from `DEFAULT_*` on first use. The VAT rate is copied onto each quotation line when the line is saved.
- `GET /api/v1/settings` (any signed-in user) returns the settings plus `serverTime` in UTC. `PATCH /api/v1/settings` needs `SETTINGS.EDIT` (the admin screen shows them with `SETTINGS.VIEW`), and values are validated: ISO currency, ISO 3166-1 alpha-3 country (`LKA`, from `modules/admin/countries`; the client has the same list), which customers and suppliers count as local, IANA timezone, VAT rate 0–100 with at most 2 decimals.
- In code: `const { currency, timezone } = await getSettings()`.

## User dropdowns

- Some forms pick a user, e.g. a quotation's sales manager. Admins choose who each such dropdown offers (Admin → Dropdowns): either users picked one by one, or every active user with one of the picked roles. Deactivated users never show.
- The dropdowns are defined in code (`USER_DROPDOWNS` in `src/modules/admin/dropdowns/dropdowns.rules.ts`); a `UserDropdown` row is written the first time one is saved, with its picked users and roles in `UserDropdownUser` / `UserDropdownRole`. Until then it offers no one.
- `GET /api/v1/dropdowns` needs `DROPDOWNS.VIEW`; `PATCH /api/v1/dropdowns/:code { source?, userIds?, roleIds? }` needs `DROPDOWNS.EDIT`.
- A feature serves its own dropdown under its own permission (`GET /api/v1/quotations/sales-managers` needs `QUOTATIONS.VIEW`), with `dropdownUsers(code)`, and checks a picked user with `isDropdownUser(code, id)`.
- To add one: a line in `USER_DROPDOWNS`, a route in the feature that returns `dropdownUsers("<CODE>")`, and the check in its service.

## Approvals

- Any screen's documents can need approval (`src/modules/admin/approvals/`). The screens that support it are listed in code (`APPROVAL_SCREENS` in `approvals.rules.ts`: internal requisitions, purchase orders and goods received notes). Admins turn approval on or off per screen (Admin → Approvals); an `ApprovalRule` row is written the first time one is saved, and until then approval is required.
- `GET /api/v1/approvals/rules` needs `APPROVALS.VIEW`; `PATCH /api/v1/approvals/rules/:screen { isRequired }` needs `APPROVALS.EDIT`.
- Who may approve or reject is only the screen's permission (`<SCREEN>.APPROVE`, `<SCREEN>.REJECT`), so a user who has it can approve their own document.
- Every decision is an `Approval` row (screen, document id, approved/rejected, reason, automatic, who and when), appended and never edited, so a document that is rejected, resubmitted and approved keeps both decisions. A rejection always has a reason (`Approval_reason_check`).
- Each screen keeps its own status (`pending → approved | rejected`) and its own approve and reject routes. The service gives it `isApprovalRequired(screen)`, `recordApproval(tx, …)` (in the transaction that changes the status, after a state-guarded update), `listApprovals(screen, id)` for its detail response, and the `rejectBody` / `approvalList` schemas. When approval is off, a document is saved as approved with an automatic `Approval` row. Steps to add a screen: the comment at the top of `approvals.rules.ts`.
- Store timestamps in UTC. Use `timezone` only for display, reports and business-day boundaries.

## Debugging

- **Logs:** in development they're pretty-printed with a `reqId`. Set `LOG_LEVEL=debug` to see cache hit/miss and db change events, and add `PRISMA_LOG_QUERIES=true` to see every SQL query with its duration.
- **Did a response come from the cache?** Check the `x-cache` response header (HIT or MISS) in the browser's network tab.
- **Breakpoints:** `npm run dev`, then in VS Code run **Attach to npm run dev**, or use **Debug server** / **Debug current test file**.
- **API docs:** `/docs` shows each route with the permission it requires. It's served when `APP_ENV` is `development` or `staging`, not in `production`. To try routes there, log in via `/api/v1/auth/login` first; the cookie is then sent automatically. `/docs/json` can be imported into Postman.
- **Health:** `GET /api/v1/health` reports `db` and `redis` status. Overall `status` is `ok`, `degraded` (Redis down, served from the database, still 200) or `down` (database down, 503).
