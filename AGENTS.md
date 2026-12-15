# GP ERP Server — Agent Guide

Backend for the GP ERP web app (frontend: sibling folder `../GP-ERP-Client`). Read this file before changing anything. Deeper
docs: `README.md` (how to add an API, permissions, caching, errors) and `ARCHITECTURE.md` (layers, rules, extending).
`docs/` holds what's easy to forget: column defaults and ids, migrations, automatic behaviour, logging, known issues,
and a build plan per screen (`docs/screens/`). Add to it when you set up something that happens on its own.
Read the relevant section there instead of guessing.

## Principles of this ERP (mandatory, read first)

GP ERP holds the company's money and stock. Every design and every change follows these three, in this order:

1. **No wrong.** Nobody can do something wrong, by accident or on purpose: every penny balances, stock matches,
   nothing breaks the rules of a document's life. This server enforces every rule (money, VAT, stock, status changes,
   permissions, which records may be linked). The frontend helps users, but it is never a guard: a rule the server
   doesn't check doesn't exist.
2. **Mistakes can be corrected.** Nobody is perfect. A user who made a mistake can put it right through a proper
   correcting action (edit a draft, cancel, reverse, adjust), and the system keeps a record of who, when and why.
   A finished document is never silently rewritten.
3. **Foolproof.** Anyone can work the app without training, and the API makes the right thing easy: it offers only
   valid choices (e.g. on an IR, only the products bought from the chosen supplier) and rejects the rest with a clear,
   plain-language error.

**Who uses it, and what each needs first:**

| Team | Works on | Needs |
|---|---|---|
| Sales | quotations, invoices | create quotations fast; right customer, product, price and stock |
| Procurement | internal requisitions, purchase orders | the supplier's products, stock levels |
| Warehouse (Zebra TC21 phones) | delivery notes, GRNs, serial numbers | verify and record deliveries quickly on a small screen |
| Management and Finance | overviews, reports | accurate figures they can trust |

**Speed and load:**

- After pressing Sign in, the user is inside the app at once. Nothing blocks the first screen; data loads behind it.
- Master data (customers, suppliers, products) is always ready for every user, whatever their team.
- Documents keep growing (28,585 invoices in December 2026, more every day). A design must stay fast at many times
  today's numbers, and keep the load on the server low: every endpoint sends only what its screen needs.
- The code stays simple and direct.

**Money (never change a value):**

- This server is the only source of an amount that is saved. Money is `Decimal @db.Decimal(14, 2)`, calculated with
  `Prisma.Decimal` only: never with JS numbers (`toNumber()` is for the JSON response, never for arithmetic).
- Totals, VAT, discounts and line amounts are calculated here from the lines. Quotations and sales invoices follow
  `docs/decisions/document-amounts.md` (calculation version 2: VAT per line, exact, rounded once and shared out) with
  `#money/documentAmounts.ts`; the client holds a character-for-character copy of that file and its examples
  (`documentAmounts.cases.json`), checked by its `npm run check:amounts`: change both together, never one. Purchase
  orders, repair and warranty invoices still use version 1 (`quotations.amounts.ts`). Totals sent by a client are never
  trusted or stored; `expectedGrandTotal` is only compared (`checkExpectedTotal`: any difference refuses with 409
  TOTALS_CHANGED and the server's figures).
- Reading, listing, syncing, caching and migrating data never round, convert or recalculate a stored amount. An import
  or migration proves that totals match before and after.
- Income (sales, repair parts, repair charges, warranty fees) is defined once, in `modules/revenue` (`revenue()`,
  after-sales plan D10): every report and overview takes its figures from there, never its own sums of invoices.
  `checkInvoiceAmounts()` lists invoices whose stored amounts don't add up; `revenue.int.test.ts` cross-checks both.
- Rounding rules, VAT calculation, decimal precision and how amounts are stored or sent change only with the user's
  explicit approval, and with tests that prove the old and new results match where they should.

**Agents:** do the right thing for performance and accuracy, not what pleases the person asking. Disagree when a
request or idea is wrong, and say why.

## Never delete data (mandatory, above every other rule)

The company's data was lost once by an agent's delete. It must never happen again.

1. **Never delete, remove, truncate, drop, overwrite or reset data, anywhere**: the database (`DELETE`, `TRUNCATE`,
   `DROP`, `deleteMany`, `delete`, an `UPDATE` that blanks or replaces values, `prisma migrate reset`, `db push
   --force-reset`, dropping or recreating a database or schema), backups (`C:\mongo-backups` and any other), files
   the user made, uploads, Redis, browser storage, Contentful, Postman or any other service. Not for test data, not to
   "clean up", not to re-run an import, not to make a script or a test pass, not even when it looks harmless.
2. **Only the user deletes.** If a task seems to need a delete, stop and tell the user exactly what would be removed and
   why. Do nothing until the user, in their own message, explicitly approves that one delete. An approval covers only
   that delete, never the next one.
3. **Repairs and imports only add.** A restore or import inserts what is missing and leaves every existing row as it is.
   A script that would delete or replace rows to start over is not written or run.
4. **Read before you write.** Before any command that writes to the database, check what it touches (`SELECT` first),
   and say what it will change. Prefer read-only queries; use a transaction for writes so a failure leaves nothing half
   done.
5. Code that deletes as a feature (a user deleting a draft through the app, soft deletes) is fine to write; running it
   against real data yourself is not.

## Rules for AI agents (mandatory)

1. **Git is read-only.** Allowed: commands that only read: `git status`, `git log`, `git diff`, `git show`,
   `git blame`, `git shortlog`, `git ls-files`, `git rev-parse`, `git branch` (listing only). Prohibited: anything that
   changes the repository, its history, the index or remotes: `commit`, `push`, `pull`, `fetch`, `merge`, `rebase`,
   `reset`, `checkout`, `switch`, `restore`, `stash`, `add`, `rm`, `mv`, `tag`, `branch -d/-m`, `cherry-pick`,
   `revert`, `clean`, `remote add/remove`, `config` (writing), `init`, `clone`, `gh pr create`, … This applies even if
   a task seems to need it. Leave changes uncommitted; the user commits. (Enforced for Claude Code by
   `.claude/hooks/git-read-only.mjs`.)
2. **Code quality first. Do only the necessary changes.** Match the surrounding code's style, naming and comment
   density. No drive-by refactors, renames or reformatting. A comment must help the next reader (a developer or an
   agent) change the code correctly: the *why* that the code can't show. No counts or lists that go stale ("12 so
   far"), no history of the change, no restating what the code says. If unsure, leave it out. (Existing comments are
   to be reviewed by the owner; don't clean them up unasked.)
3. **Ask before broad changes:** a new dependency, a new top-level folder, a change to `platform/`, or a change across
   many modules. Explain the plan first. Exception: adding a feature's own permission codes to
   `src/platform/security/permissions.ts` is a normal part of every new feature (see "Access" below), not a platform
   change. Do it without asking.
4. **The database is shared and real (`ERP-DB`).** Never reset, drop or `prisma db push`. Never run `npm run db:seed`,
   insert data, or run `npm run test:int` without asking (the integration tests use `ERP-DB` and use up user ids).
   Write migrations, but let the user apply them (`docs/migrations.md` → Rules).
5. **Secrets:** don't read or print `.env`; use `.env.example` for variable names. Mask passwords in any URL you show.
6. **Frontend (`../GP-ERP-Client`):** it has its own `AGENTS.md`. Don't edit it unless asked; tell the user which change the
   frontend needs.
7. **Verify before reporting done:** `npm run typecheck`, `npm run lint`, `npm test` and `npm run build` must pass.
   Say what you checked and what you didn't. Update `README.md` / `ARCHITECTURE.md` when behavior or structure changes.

## Stack

Node 24 · TypeScript (strict, ESM) · Fastify 5 · zod 4 (`fastify-type-provider-zod`) · Prisma 7 (`@prisma/adapter-pg`)
· PostgreSQL · Redis (ioredis) · pino · Vitest. Package manager: **npm**.

## Commands

```bash
npm run dev          # http://localhost:3000, docs at /docs, debugger on 9229
npm run typecheck    # tsc
npm run lint         # eslint, which also enforces the layering and import rules
npm test             # unit tests, no DB/Redis needed
npm run build        # clean dist/ + compile
npm run db:migrate -- --name <name>   # new migration from schema.prisma + cache triggers + generate
```

Run TypeScript entry points with `tsx --conditions=development` (needed for the `#` aliases); the npm scripts do.

## Layout (details: ARCHITECTURE.md)

```
src/server.ts · app.ts       entry point · app setup (all modules mounted under /api/v1)
src/config/env.ts            every env var, validated with zod
src/platform/                how the app works: core (db, redis, logger) · cache · http · security
src/modules/<name>/          one folder per feature: <name>.schema.ts · .service.ts · .routes.ts · .int.test.ts
src/generated/               Prisma client (generated, never edit)
prisma/                      schema.prisma · migrations/ · seed.ts
test/                        helpers.ts · app.test.ts (wiring + access matrix)
```

- Dependencies point down: `modules → platform`. `platform/` never imports `modules/`. `platform/core/` imports only
  `#config` and `#generated`.
- Imports: `#core/…`, `#cache/…`, `#http/…`, `#security/…`, `#config/…`, `#modules/…`, `#generated/…`, `#test/…`
  across folders, `./x.js` within a folder. Never `../`. Always write the `.js` extension.
- `*.plugin.ts` = Fastify plugin registered in `app.ts`; everything else is plain functions.

## How things are done here

- **New API:** follow `src/modules/customers/` and README → "Adding an API". Routes are discovered automatically; don't
  edit `app.ts`.
- **Services** take plain arguments plus an `Actor` (`actorOf(req)`) and never touch `request`/`reply`. They return
  Prisma rows; the zod response schema shapes the output.
- **Errors:** throw `AppError` subclasses from `#http/errors.js` (or a feature's `<name>.errors.ts`). Never format error
  responses by hand.
- **Access:** every route under `/api/v1` needs a session by default. `config: { public: true }` or
  `config: { permission: "SCREEN.ACTION" }`. Codes live in `src/platform/security/permissions.ts` (synced to the DB at
  boot). Users get permissions only through their role. Add every new route to the access matrix in `test/app.test.ts`.
- **Big lists** (see `docs/plans/list-loading.md`). A document list takes `since` (its window: created on or after that
  day plus every older one still open) and `q` (Advanced search: every word of 3+ characters must match; more than 100
  rows only with `q`, never more than 1,000); copy an existing one (`invoices`). Master data (customers, suppliers,
  products) has `GET /<list>/sync[?since=]`: lean rows (`<name>Row`, only what lists, pickers and forms show, never
  cost), and with `since` only the rows whose `changedAtMs` (set by a database trigger on every write) is newer, deleted
  ones included (`src/platform/http/pagination.ts`). `/by-ids` sends the same lean rows. A field a list, picker or form
  needs goes into the row schema and the client's `<name>RowFields` together.
- **Every new feature (screen or entity) gets its own permission group.** Add `<SCREEN>: { VIEW, CREATE, EDIT, DELETE }`
  to `permissions.ts` (only the actions it has) and use those codes on its routes. Never reuse another screen's codes,
  even for a closely related feature (categories get `CATEGORIES.*`, not `PRODUCTS.*`); otherwise an admin can't grant
  it separately in the role editor. New codes reach Super Admin (the system role) at once; every other role gets them only
  when an admin ticks them in the role editor. Say so when you report done.

## New feature checklist

Step-by-step walkthrough with code for every file, backend and frontend: `ADDING-A-FEATURE.md` (Suppliers example).
Report each item as done or not done. A feature isn't finished until all of them are.

1. Model with the audit columns → `npm run db:migrate`.
2. Module folder: schema · service · routes · int test (copy `src/modules/customers/`).
3. Own permission group in `permissions.ts`, used on every route.
4. Every route in the access matrix (`test/app.test.ts`).
5. README / ARCHITECTURE updated if behavior or structure changed.
6. **Frontend handoff** for the user to pass to the frontend agent (`../GP-ERP-Client`): the new endpoints (method,
   path, body, response), the new permission keys (they go into `PermissionKey` in `src/app/auth.ts` and appear in
   the role editor), and any changed fields or ids on existing endpoints.
- **Caching:** `config: { cache: ["Table", …] }` on GET routes, listing every table the response reads. Invalidation is
  automatic (Postgres triggers). Use `cache.remember()` outside routes.
- **Database changes:** edit `prisma/schema.prisma`, run `npm run db:migrate`. **Never edit an applied migration:**
  Prisma checksums them. Mark hand-written SQL with `-- hand-written:`. Timestamps are `@db.Timestamptz(3)`; money is
  `Decimal @db.Decimal(14, 2)` with `money` from `#http/fields.js`.
- **Every table ends with the audit columns, in this order:** `createdBy`, `createdAt`, `modifiedBy`, `modifiedAt`,
  `isDeleted`. The only exceptions are `Session` and the link tables (`RolePermission`, `UserDropdownUser`, `UserDropdownRole`). Copy them from an existing model (e.g. `Product`): `createdBy`/`modifiedBy`
  link to `User` and are set from the actor (NULL = written by the system); `modifiedAt` is NULL until the first change
  (no `updatedAt`); `isDeleted = true` is a soft delete. `test/schema.test.ts` fails if a table breaks this.
- **Users:** ids are `USER00001…` from `next_user_id()`. Delete is soft (`isDeleted = true`). The audit columns
  `createdBy/createdAt/modifiedBy/modifiedAt` are set from the actor and never accepted from clients.
- **Branches:** every user belongs to one (`User.branchId`); `01` is the Main Branch. A branch's code is given by the
  server and never changes (it goes into document numbers). Read with any session; `BRANCHES.*` is Super-Admin-only.
  Every document (quotation, sales order, invoice, delivery note, IR, PO, GRN) has `branchId`, the creator's, set from
  `actor.branchId` on create and never changed; a new document type does the same.
- **Warehouses:** where stock physically is (`Warehouse`; `Main` and `Replacement` from the migration). Not tied to
  branches or users. Read with any session; `WAREHOUSES.*` (any admin may give them) for the Admin card and changes.
  A warehouse holding stock or units, or one an open stock transfer goes from or to, can't be deleted. Nor can a
  product holding stock (on hand anywhere, or in transit): `409 PRODUCT_HAS_STOCK`, adjust it to 0 first.
- **Stock** (`modules/stock`, `docs/plans/warehouses.md` §3): a product has `stockAvailable` (can still be sold),
  `stockCommitted` (sold on a finalized invoice, not yet issued) and `stockInTransit` (sent on a stock transfer, not
  yet received); per warehouse `StockLevel.onHand` and `reserved` (on transfers, not yet sent). Only the stock module's
  movement functions change them (`receive`, `commit`, `release`, `issue`, `returnIssued`, `adjust`, `unissue` (a completed repair reopened or cancelled), and for transfers
  `reserve`, `unreserve`, `reserveForInvoice`, `unreserveForInvoice`, `send`, `receiveTransfer`, `receiveForInvoice`),
  each writing a `StockMovement` with its `kind` and warehouse, and refusing (409 `NOT_ENOUGH_STOCK`) any figure below
  zero or free stock (on hand − reserved) below zero, so nothing takes reserved goods. Rule: available = Σ on hand −
  committed − Σ reserved, in transit = what transfer lines sent and didn't receive; `GET /stock/check` lists any
  product that breaks it. Finalizing commits, issuing a delivery note takes the goods out. Products, `GET
  /stock` and the live stock event carry every figure, with `stockOnHand` per warehouse (`stockLevelsOnHand` /
  `withStockOnHand` when reading a product); a movement writes `StockLevel` before `Product`, whose update sends the
  event. `GET /stock/movements?productId=` lists a product's movements. Where goods are
  handled the client sends the warehouse the worker picked (`pickedWarehouseId` in the schema, `pickedWarehouse(tx, id)`
  in the service: 400 when missing or deleted, and locked so it can't be deleted meanwhile): GRN deliveries and serials,
  invoice scans (one warehouse per invoice), a delivery note's verifier (issuing uses that warehouse) and stock
  adjustments. Tests give a product stock with `putStockInMain`; `replacementWarehouseId()` is an empty one.
- **Stock transfers** (`modules/stock-transfers`, `docs/plans/warehouses.md` §5.4): made (reserves in the source),
  approved (Admin → Approvals, `STOCK_TRANSFERS`), sent in shipments and received in receipts until complete; cancel
  only before anything is sent. A line with `invoiceId` moves that invoice's committed stock: the invoice's delivery
  note can't be verified or issued while any is on a transfer (409 `INVOICE_STOCK_ON_TRANSFER`), and cancelling the
  invoice releases only what is still committed (`invoiceStockOnTransfers`). Locks: transfer, invoices, products,
  units.
- **Document numbers:** every new document is numbered by the service, in the transaction that saves it:
  `nextDocumentNumber(tx, "IN", branchId, { draft })` (`modules/numbers`) → `IN26DEC01000001` (type, year, month,
  branch code, a counter per type, branch and month; drafts `…-draft`). The branch is the document's, not the user
  acting on it. A new document type adds its two letters to `DocumentType`. Old numbers are never changed.

## Porting from the old system

The old system (Express + MongoDB backend, Gatsby client) is at `C:UsersmadhaDocumentsDevelopment-22-10-2026`.
Features are ported, not copied: analyse the old code, write a plan in `docs/plans/<feature>.md` (shape:
`docs/plans/invoices.md`), agree the open questions with the owner, then build in this project's patterns.
Procurement (internal requisitions, purchase orders, GRNs) starts from `docs/plans/supply.md`.
**Done: branches, warehouses, stock transfers and the new document numbers** (2026-12-05), from
`docs/plans/warehouses.md` (both repos): its §2 holds the owner's decisions and §8 the work log. Anything about
stock, branches or numbering follows that plan.

## After sales and the sales documents

**They are planned in `docs/plans/after-sales.md`** (repairs and warranty replacements, both repos; read its §0
first). Until that plan's steps change it, the rest of this section holds.

Repair received notes exist (`modules/repair-received-notes`, steps 1 and 2: received, Confirm Repair; the `TECHNICIAN` dropdown; `RN` numbers), and so do repairs (`modules/repairs`, step 3, server only: `RP` numbers, parts held and used through the stock module, serial units held with `RepairSerialItem`). The note is the head of its repair job (plan D20): cancel and reopen of the whole job are the note's routes, and every step is in `RepairJobEvent`. Finding the invoice an item was sold on: `GET /invoices/find`, `invoices.find.ts` (a screen that uses it adds its permission to `FIND_INVOICE_PERMISSIONS`). Repairs are invoiced by `modules/repair-invoices` (step 5, D22): an `Invoice` of type `service` with `repairId` (no quotation, no sales order), its own routes, keys `REPAIR_INVOICES.*` and live event `repairInvoice`; it moves no stock, and finalizing it makes the job `issued`. The generic invoice routes leave repair invoices out or refuse them (`409 REPAIR_INVOICE`). Troubleshoots exist on the server (`modules/troubleshoots`, step 7: `TS` numbers, the replacement email over SMTP, plan D23; optional and sent once, D28). After-sales guards (step 12, D27) are permission keys a service checks against what is changed: the route passes `req.user.permissions` as `granted` and the service throws `ForbiddenError(key, message)`; a new guard follows `makesFree` / `changesPrices` / `changesFee` (a rule in the module's rules file, a check in its service). Every claim is issued on a warranty invoice (`modules/warranty-invoices`, step 9, D5, D24, D26): an `Invoice` of type `warranty` with `warrantyClaimId`, the replacement units at 0.00 with the warranty each gets, the fee as its charge; it moves stock like a sales invoice (`finalizeStock` / `cancelStock` in `invoices.service.ts`) and its delivery note's issuing issues the claim. The generic invoice routes refuse it, `GET /invoices/:id` included (`409 WARRANTY_INVOICE`; a repair invoice `409 REPAIR_INVOICE`), so the client sends such links to the invoice's own page. Quotations and the invoices made from them (or with `INVOICES.CREATE_DIRECT`) are for sales only (plan step 11,
D7; `20261209120000_quotations_sales_only`): a quotation has no type, charge or references, a sales invoice is `type
sales` with no charge, and the CHECK "Invoice_sales_only_check" lets a service or warranty `Invoice` be only a repair's
(`repairId`), a warranty claim's (`warrantyClaimId`) or an imported old one (`isImported`). The invoice's type fields
(`repairReceiveNoteId`, `troubleshootId` as old-system text, the `oldInvoiceId` / `oldSerialItemId` links with their
numbers, `productModel`) are only on those; `quotations.references.ts` checks the links for the after-sales modules.
Serial numbers follow `docs/plans/serial-numbers.md` §C: stock is counted in quantities, a serial is optional at the
GRN and recorded at sale, and every rule about units is in `modules/serial-items/serial-items.units.ts` (read it before
changing anything about units). Delivery notes exist (`src/modules/delivery-notes/`) up to issuing: draft on finalize, item
verifier, then item issuer; "Delivered", dispatch date, delivery method and the PDF aren't built yet.

## Known pitfalls

- zod `.partial()` keeps `.default()`s, so building an update schema from a create schema with defaults makes PATCH
  reset fields. Build update schemas from fields without defaults (see `products.schema.ts`).
- `Prisma.<Model>GetPayload` ignores the global `omit` (`passwordHash`): wrap it in `Omit<…, "passwordHash">`.
- Log in to `/docs` via `POST /api/v1/auth/login` before trying protected routes there (cookie auth).
- The database session runs in `Asia/Colombo` and the Prisma pg adapter sends times without an offset, so a time the
  app saves and one the database makes (`now()`, a trigger, a SQL migration) are 5:30 apart (`docs/known-issues.md`).
  Never compare the two kinds; for "changed since" use database milliseconds, like `changedAtMs`.
