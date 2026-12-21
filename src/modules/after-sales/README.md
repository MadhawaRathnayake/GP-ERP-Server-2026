# after-sales: repairs and warranty replacements

| Module | URL | Frontend page | What it is |
|---|---|---|---|
| `repair-received-notes/` | `/api/v1/repair-received-notes` | `pages/RepairReceivedNotes` | RN: an item a customer brings in; the head of its repair job |
| `repairs/` | `/api/v1/repairs` | `pages/Repairs` | RP: the repair itself, its spare parts and service charge |
| `repair-invoices/` | `/api/v1/repair-invoices` | `pages/MoneyDocuments/RepairInvoices` | the invoice for a completed repair |
| `troubleshoots/` | `/api/v1/troubleshoots` | `pages/Troubleshoots` | TS: a warranty claim (fault report, replacement email) |
| `warranty-invoices/` | `/api/v1/warranty-invoices` | `pages/MoneyDocuments/WarrantyInvoices` | the invoice a warranty replacement is issued on |

Two flows. Repair: **RN → repair → repair invoice**. Warranty: **troubleshoot → warranty invoice → delivery note**.
The whole plan: `docs/plans/after-sales.md`.

## Repair job (repair received note + repair)

| RN status | Repair status | Means |
|---|---|---|
| `received` | | item taken in; can be edited |
| `repairConfirmed` | | Confirm Repair |
| `repairCreated` | `inProgress` | the repair was made; its parts are held |
| `repairCompleted` | `completed` | parts used, service charge set |
| `issued` | `issued` | its repair invoice was finalized |
| `cancelled` | `cancelled` | the whole job cancelled (from the note, at any step); `reopen` brings it back to that step |

- Every step is written to the job's history (`RepairJobEvent`, `repair-received-notes.service.history.ts`).
- **Stock (repairs, `repairs.service.parts.ts`):** parts are **held** when added (committed: on hand, no longer
  available); Complete **issues** them from their warehouses and their units become `usedForRepair`; reopening a
  completed repair puts them back on hand and held (`unissued`); cancelling gives everything back.
- While a repair has a live invoice, Reopen and cancelling the job are refused (`409 REPAIR_INVOICED`).

## Repair invoices

`draft` → `paymentConfirmed` / `creditConfirmed` (undo back to `draft`) → `finalized`; `cancelled` (from draft or
confirmed) or `cancelledAfterFinalized`.

- An `Invoice` of type `service` with `repairId`; no quotation, no sales order, no delivery note.
- **Money:** one line per part plus the service charge, each with VAT (`repairInvoiceTotals` in
  `repair-invoices.rules.ts`, calculation version 1). Other prices need `REPAIR_INVOICES.CHANGE_PRICES`.
- **Stock:** none (the parts left on Complete). Finalizing makes the job `issued`; cancelling a finalized one takes it
  back to `completed`.

## Troubleshoots (warranty claims)

| Status | Means |
|---|---|
| `inProgress` | the fault report is being written |
| `replacementConfirmed` | the manufacturer approved a replacement |
| `emailSent` | the customer was emailed (optional, once; again with `TROUBLESHOOTS.RESEND_EMAIL`) |
| `invoiced` | its warranty invoice was finalized |
| `issued` | that invoice's delivery note was issued: the replacement left |
| `cancelled` | cancelled |

What each status allows: `STATUSES_FOR` in `troubleshoots.rules.ts`. The email: `troubleshoots.email.ts` (SMTP).

## Warranty invoices

`draft` → (`paymentConfirmed` / `creditConfirmed` when it has a fee) → `finalized`; `cancelled` or
`cancelledAfterFinalized` (Reverse issue, needs `WARRANTY_INVOICES.REVERSE_ISSUE`).

- An `Invoice` of type `warranty` with `warrantyClaimId`. Replacement lines are 0.00 with the warranty each unit gets
  (`lineWarranty` in `warranty-invoices.rules.ts`); the claim's fee is its charge (`warrantyInvoiceTotals`).
- **Stock:** moves like a sales invoice: finalizing commits the units and makes the delivery note (`finalizeStock` in
  `sales/invoices/invoices.service.stock.ts`); issuing that note issues the claim and marks the faulty unit `replaced`.
  Reverse issue brings stock and units back (`cancelStock`).
- Lines and claims: `warranty-invoices.service.lines.ts`, `warranty-invoices.service.claims.ts`.

## Guards

Some permission keys depend on what is changed, so the service checks them (the route passes `req.user.permissions`):
`REPAIRS.NO_CHARGE`, `REPAIR_INVOICES.CHANGE_PRICES`, `WARRANTY_INVOICES.CHANGE_FEE`,
`REPAIR_RECEIVED_NOTES.CANCEL_COMPLETED`, `WARRANTY_INVOICES.REVERSE_ISSUE`, `TROUBLESHOOTS.RESEND_EMAIL`.

## Creating a document twice

Every document create here takes the `Idempotency-Key` header: a repeated create with the same key returns the
first document and takes no second number or stock (`platform/http/requestKey.ts`).
