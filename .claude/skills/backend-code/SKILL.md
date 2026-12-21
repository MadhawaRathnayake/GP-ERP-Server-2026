---
name: backend-code
description: How GP ERP server code is written. Use whenever writing, changing, reviewing or debugging any file in GP-ERP-Server (src/, prisma/, test/, scripts/): module layout, layers, services, schemas, rules, transactions, money, errors, tests, comments. Read it before the first edit.
---

# Backend code: correct first, every rule in one place

The server is the only guard of the company's money and stock. Anyone, a new developer or an agent, must be able to
find where a rule lives, read it once, and trust that nothing else does it differently. When goals clash: **correct →
fast → simple to read → short**.

Unlike the frontend (where pages copy small helpers on purpose), **the backend does not repeat itself.** A rule, a
calculation, a lock or a check written twice will one day differ, and the data will be wrong.

## Principles

1. **Single source of truth (DRY).** Every business rule, calculation and check lives in exactly one function. Before
   writing one, search for it (`grep` the verb: `lock`, `assert`, `check`, `next…`, `…Amounts`). If it exists, call
   it; if it exists in the wrong place, move it to its owner, don't copy it.
2. **Each module owns its data (high cohesion, low coupling).** Only the stock module changes stock, only numbers
   numbers documents, only approvals records approvals, only revenue defines income. Another module calls the owner's
   exported function; it never writes the owner's tables itself.
3. **Dependencies point down.** `routes → service → (rules, other modules' services) → platform`. `platform/` never
   imports `modules/`. Something two or more modules need that belongs to none of them (search words, date fields,
   list limits, money maths) lives in `platform/`, not in the first module that wrote it.
4. **Single responsibility per file.** `*.routes.ts` wires HTTP only; `*.schema.ts` is zod shapes only; `*.service.ts`
   reads and writes; `*.rules.ts` holds pure decisions (no database) so they can be unit-tested. A service past ~400
   lines is split by what it does (`invoices.service.serials.ts`, `invoices.service.find.ts`), not by size alone.
5. **Simplest form (KISS, YAGNI).** Plain exported functions with plain arguments. No classes, DI containers,
   repositories, generic base services or factories. Build what a screen needs now.
6. **Fail loudly and early.** Validate at the edge with zod; refuse a broken rule with an `AppError` and a plain
   sentence. Never return a half-done result; never swallow an error.
7. **Names say what things do** (`commitStock`, `assertActiveCustomer`, `nextDocumentNumber`).

## Module layout (reference: `src/modules/master-data/customers/`; map: `src/modules/README.md`)

Modules are grouped by area, named like the frontend's sidebar sections:

| Area | Modules |
|---|---|
| `master-data/` | customers, suppliers, products, categories, accessories, product-sync |
| `sales/` | quotations, invoices, delivery-notes, sales-overview |
| `procurement/` | internal-requisitions, purchase-orders, goods-received-notes, purchase-overview |
| `warehouse/` | stock, stock-transfers, serial-items, warehouses |
| `after-sales/` | repair-received-notes, repairs, repair-invoices, troubleshoots, warranty-invoices |
| `admin/` | users, roles, permissions, branches, settings, dropdowns, approvals, countries |
| `system/` | auth, numbers, events, health |
| `reports/` | revenue (each new report is a module here) |

Each area has a `README.md`: its modules, their frontend pages, document statuses, where stock and money change. Update
it when a module's behaviour changes. A new module goes into the area that fits; a new area needs the owner's approval.

```
src/modules/<area>/<name>/
  <name>.routes.ts            the URLs: schema, permission, cache tables, then one service call. No business logic
  <name>.schema.ts            zod request and response shapes; types come from z.infer
  <name>.service.ts           the steps: reads, writes, transactions, locks; plain args + Actor
  <name>.rules.ts             pure business rules (status changes, amounts, what's allowed): no database, no I/O, unit-tested
  <name>.errors.ts            the module's AppError subclasses
  <name>.events.ts            the live events it sends
  <name>.service.<part>.ts    more database steps, split by meaning (invoices.service.stock.ts, roles.service.access.ts)
  <name>.rules.<part>.ts      more pure rules, split by meaning (sales-overview.rules.lifecycle.ts)
  <name>.<system>.ts          talking to an outside system (product-sync.contentful.ts, troubleshoots.email.ts)
  tests/                      every test of the module: *.test.ts (unit) and *.int.test.ts (real database), fixtures
```

- Only the files a module needs. A file that reads the database is a `service`, never a `rules` file.
- Mounting: `app.ts` mounts every `<area>/<name>/<name>.routes.ts` at `/api/v1/<name>` (the area isn't in the URL).
  `sales/sales-overview` and `procurement/purchase-overview` keep their old URLs (`/sales-orders`,
  `/procurement-orders`) by exporting `urlPrefix` from their routes file; their permission keys, events and Prisma
  models keep the old names too. Never rename a URL, permission key or event when moving a module.
- Imports: `#core/ #http/ #security/ #cache/ #money/ #config/ #modules/<area>/<name>/ #generated/` across folders,
  `./x.js` inside a module folder, `../x.js` from its `tests/` to the module, always the `.js` extension.
- Import another module only through its service, rules, schema or errors exports. Never its routes or private helpers.

## Inside a file

- Order: imports; constants; types; exported functions in the order a reader meets them (list → get → create →
  update → delete → actions); private helpers last.
- A blank line between top-level declarations; none inside a short function. Use blank lines inside a long function
  only to separate its steps (load → check → write → send event).
- One function does one thing and is named for it. Arguments are plain values plus `actor: Actor`; never `request` or
  `reply` in a service.
- TypeScript strict, ESM, no `any`, no `@ts-ignore`, no non-null `!` on data from the database.

## Data and transactions

- A write that touches more than one row or table runs in one `db.$transaction`, so a failure leaves nothing half done.
  Pass `tx` down; inside a transaction never use `db`.
- Lock before checking what you're about to change (`SELECT … FOR UPDATE`, ordered by id so two requests can't
  deadlock), using the owner's lock function.
- Every document create takes `Idempotency-Key`: the route passes `readRequestKey(req.headers)` to the service, whose
  transaction starts with `documentMadeWith(tx, table, requestKey)` (return that id if found, before any number, lock
  or stock move) and saves `requestKey` on the document (`#http/requestKey.js`).
- Stock changes only through the stock module's movement functions; document numbers only through
  `nextDocumentNumber`; approvals only through the approvals module.
- Every table ends with the audit columns; set `createdBy` / `modifiedBy` / `modifiedAt` from the actor, never from the
  client. Soft delete (`isDeleted`), never a real delete of business data.
- Send only what the screen needs (`select` / row schemas). Lists are paged or windowed; never load a whole document
  table.

## Money

`Decimal(14, 2)` and `Prisma.Decimal` arithmetic only; `toNumber()` only for the response. Amounts are calculated in
one place (`#money/documentAmounts.ts`, its client copy checked by `check:amounts`) and income in `modules/reports/revenue`.
Never trust or store a total sent by a client. Rounding, VAT and precision change only with the owner's approval and
tests proving old and new results.

## Errors

Throw `AppError` subclasses (`#http/errors.js` or `<name>.errors.ts`) with a code and a sentence a user understands.
Never build an error response by hand.

## Tests

- `*.rules.ts` and pure functions: unit tests in the module's `tests/` folder (`npm test`, no database).
- A new route goes into the access matrix (`test/app.test.ts`).
- Integration tests use the real shared database: write them, but run `npm run test:int` only when the owner agrees.

## Comments

Only the *why* the code can't show: the business rule behind a check, a lock's reason, a plan decision (`plan D20`).
No history, no dates, no counts that go stale, no restating the code.

## Before reporting done

`npm run typecheck`, `npm run lint`, `npm test`, `npm run build` pass. Say what you checked and what you didn't, and
hand the frontend changes (endpoints, fields, permission keys) to the user.
