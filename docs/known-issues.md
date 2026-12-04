# Known issues

Problems found in the code but not fixed yet. Delete an entry when it's fixed.

Last checked: 2026-11-03.

## Times are stored 5:30 early (database session timezone)

Found 2026-12-03. The database session runs in `Asia/Colombo`, and the Prisma pg adapter sends a `Date` as wall-clock
text without an offset, which Postgres reads in the session's timezone. So a time the app saves is stored 5:30 early
as an instant (sent `10:00Z`, stored `10:00+05:30` = `04:30Z`); reading it through Prisma shifts it back, so the app
looks right. Times the database makes itself (`now()`, `CURRENT_TIMESTAMP` defaults, triggers, SQL migrations) are
true instants, so they are 5:30 apart from the app's in any comparison, and SQL reports see the app's times 5:30 early.
The master-data sync avoids it with plain milliseconds (`changedAtMs`). The fix (the pool's session `TimeZone=UTC`
in `src/platform/core/db.ts`) changes how every stored time reads, so it needs a plan for the existing rows first: which
were written by the app (shifted) and which by the database or imports (true).

## Suppliers: small bugs in the module

- `suppliers.routes.ts`: `GET /:id` has no `cache: ["Supplier"]`.
- `suppliers.service.ts`: `getSupplier` says "Customer … not found", and `?q=` doesn't search `code` although the
  query's description says it does.

## Comments that don't match the ids

- `schema.prisma`: the comment above `model Customer` says `CUS000001`; ids are `CUST000001`.

## Duplicate indexes

- `@@index([id])` on Customer and Supplier repeats the primary key's index. The migrations that created them are
  applied, so remove the line from both models and drop `Customer_id_idx` and `Supplier_id_idx` in a new migration.
