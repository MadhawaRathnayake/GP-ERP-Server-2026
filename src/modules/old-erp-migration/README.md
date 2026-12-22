# old-erp-migration: moving the old ERP's data

Moves the old ERP (MongoDB) into this one, step by step, and keeps the written proof of every step. It stands alone: no
other module imports it and it has no routes, so the folder and its line in `package.json` can be removed once the old
ERP is retired.

## Running it

```bash
npm run old-erp -- all C:/mongo-backups/gp-system-backend        # or: inventory, users
npm run old-erp -- import-users C:/mongo-backups/gp-system-backend --database <name>            # preview
npm run old-erp -- import-users C:/mongo-backups/gp-system-backend --database <name> --apply    # writes
```

- It needs a `mongodump` folder and `bsondump` (MongoDB Database Tools) on the PATH.
- `inventory`, `users` and `all` only read the backup and write `records/<day of the backup>/`. They use no database.
- `import-users` uses the database of `DATABASE_URL` and stops when its name isn't `<name>`. Without `--apply` it only
  shows what it would add. It never touches `ERP-DB`. Run again, it adds only what is missing, and reports what differs.
- On a server, after `npm run build`: `node dist/src/modules/old-erp-migration/old-erp.cli.js all <backup dir> --out <dir>`.
- It ends with an error when something in the backup has no place in the plan.

The records are generated: change the decisions or the code and run it again, never the records. They hold staff names,
emails and phone numbers, so share them with care. Passwords and sign-in tokens are never written.

## Rules

1. **Nothing is lost silently.** What can't be moved, or is moved differently, is listed in the step's record.
2. **Decisions are the owner's.** They are written in a `*.decisions.ts` file and stay proposals until approved.
3. **One step at a time**, in the order of `old-erp.plan.ts`: record, the owner's approval, import, check.
4. **An import only adds**, into a new database. It never deletes or replaces rows.
5. **Amounts are never recalculated without saying so.** Numbers from the backup stay text until they become a `Decimal`.

## Progress

| Step | Record | Approved | Imported |
|---|---|---|---|
| 0 Inventory and empty database | made | – | – |
| 1 Roles and users | made | yes, decisions in `LOG.md` | 2026-12-22, `GP-ERP-SYSTEM-PROD` |
| 2 to 13 | see the inventory for the order | | |

## Files

| File | Holds |
|---|---|
| `old-erp.cli.ts` | the command |
| `old-erp.backup.ts` | reading the backup |
| `old-erp.plan.ts` | the steps, and where every old collection goes |
| `old-erp.inventory.ts` | step 0 |
| `old-erp.users.ts`, `.rules.ts`, `.decisions.ts` | step 1: reading, matching people, who becomes whom |
| `old-erp.users.import.ts` | step 1: adding the roles and users to the new database |
| `old-erp.markdown.ts` | tables and dates in the records |
| `records/` | the generated proof, one folder per backup |
| `LOG.md` | the owner's decisions and what is open, only as they stand now |

The scripts `scripts/import-old-*.ts` are the first attempt (November 2026). Their rules are a source for the next
steps, but don't run them: `import-old-data.ts` empties tables before it writes.
