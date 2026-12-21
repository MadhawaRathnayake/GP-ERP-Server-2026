# reports: figures for management

| Module | URL | Frontend page | What it is |
|---|---|---|---|
| `revenue/` | none yet | none yet (`pages/Reports` will use it) | the one definition of income |

New reports and summaries go here, one small module per report (`<name>-report/`: routes, schema, service, tests).
How they are built, simply: `docs/plans/reports.md`.

## revenue

- `revenue({ from, to, branchId? })` (`revenue.service.ts`): income by kind and month, summed by the database from
  finalized invoices' **stored** amounts. Nothing is recalculated or rounded.
- What counts, and as which kind (`revenue.rules.ts`): sales invoices = sales; repair invoices = repair parts and
  repair charges; warranty invoices = warranty fees.
- An invoice counts in the month it was finalized. One cancelled later counts again as a minus in the month it was
  cancelled, so a month's figures never change once it is over.
- `checkInvoiceAmounts()` lists invoices whose stored amounts don't add up; `tests/revenue.int.test.ts` cross-checks both.

**Rule:** every report and overview takes income from `revenue()`, never its own sums of invoices.
