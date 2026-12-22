# reports: figures for management

| Module | URL | Frontend page | What it is |
|---|---|---|---|
| `revenue/` | none yet | none yet (`pages/Reports` will use it) | the one definition of income |
| `invoice-report/` | `/invoice-report`, `/invoice-report/excel` | `pages/Reports/InvoiceReport/` | invoices of every kind (sales, service, warranty) finalized in a period (by finalized date; ones cancelled since counted apart); the reference report |
| `item-report/` | `/item-report`, `/item-report/excel` | `pages/Reports/ItemReport/` | one row per line of the same invoices (cost only in the Excel) |
| `quotation-report/` | `/quotation-report`, `/quotation-report/excel` | `pages/Reports/QuotationReport/` | quotations dated in a period, in every status or one (counts per status) |
| `sales-summary/` | `/sales-summary` | `pages/Reports/SalesSummary/` | net sales without VAT of a month and the 5 before, by month, day, category and top customer (a cancel after finalize is a minus in its cancel month) |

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

`revenue()` is a reference, not a rule (it was built without the owner's agreement): a report may use its own query,
and `revenue()` is changed when a report needs it better.
