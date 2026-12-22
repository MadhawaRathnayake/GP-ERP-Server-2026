# procurement: request, order, receive

| Module | URL | Frontend page | What it is |
|---|---|---|---|
| `internal-requisitions/` | `/api/v1/internal-requisitions` | `pages/InternalRequisitions` | IR: a request to buy products from one supplier |
| `purchase-orders/` | `/api/v1/purchase-orders` | `pages/MoneyDocuments/PurchaseOrders` | PO: the order sent to the supplier (local IRs only) |
| `goods-received-notes/` | `/api/v1/goods-received-notes` | `pages/GoodsReceivedNotes` | GRN: the goods that arrived, in deliveries |
| `purchase-overview/` | `/api/v1/procurement-orders` (old URL, `urlPrefix`) | `pages/PurchaseOverview` | read only: one row per IR with its PO and GRN |

A purchase: **IR → PO → GRN**. An international IR has no PO: its GRN is made from the approved IR. The whole life of
each document, and why: `docs/decisions/document-lifecycles.md`. Each document's last step is set by its own action
that makes the next document (an IR becomes `poCreated` when its PO is saved), never by a later document.

Cancelling never reaches across documents: a document whose next one is alive refuses with "<number> has already been
created. Cancel it before cancelling this …". Cancel from the end of the chain back to the start.

## Internal requisitions

| Status | Means | Next |
|---|---|---|
| `pending` | saved, waits for approval (or `approved` at once when Admin → Approvals turns approval off) | `approved`, `rejected`, `cancelled` |
| `rejected` | has a reason; editing it submits it again (`pending`) | `pending`, `cancelled` |
| `approved` | may get its PO (local) or its GRN (international) | `poCreated`, `grnCreated`, `cancelledAfterApproved` |
| `poCreated` | its PO was saved (local) | `cancelledAfterFinalized` once the PO is cancelled |
| `grnCreated` | its draft GRN was made (international, `POST /:id/goods-received-note`) | `cancelledAfterFinalized` once the GRN is cancelled |
| `cancelled`, `cancelledAfterApproved`, `cancelledAfterFinalized` | cancelled with a reason, from pending/rejected, approved, or poCreated/grnCreated | |

- **Stock / money:** none. Each line stores the product's available stock when saved (`stockInHand`), for reading only.
- The detail says `approvedAutomatically` when it was saved while approval was off: the client leaves out its Approved step.

## Purchase orders

| Status | Means | Next |
|---|---|---|
| `pending` | saved, waits for approval (or `approved` at once) | `approved`, `rejected`, `cancelled` |
| `rejected` | has a reason; editing submits it again | `pending`, `cancelled` |
| `approved` | sent to the supplier; its GRN may be made (`POST /:id/goods-received-note`) | `grnCreated`, `cancelledAfterApproved` |
| `grnCreated` | its draft GRN was made | `cancelledAfterFinalized` once the GRN is cancelled |
| `cancelled`, `cancelledAfterApproved`, `cancelledAfterFinalized` | cancelled with a reason; the IR is left as it is | |

- One PO per local IR. "Approve & create purchase order" on a pending IR approves the IR in the same transaction.
- Lines are the IR's products only (repriced, discounted, fewer; never others).
- **Money:** amounts by the server, calculation version 1 (`#money/lineAmounts.ts`), VAT rate from settings.
- **Stock:** none. `approvedAutomatically` on the detail, as on the IR.

## Goods received notes

| Status | Means | Next |
|---|---|---|
| `draft` | made from an approved PO or international IR; deliveries may be entered; **nothing in stock** | `partiallyCompleted`, `cancelled` |
| `partiallyCompleted` | the entered goods are in stock; still editable | `completed`, `completedIncomplete` |
| `completed` | every line arrived in full (or more) | |
| `completedIncomplete` | closed with goods still short; needs a reason (`incompleteReason`) | |
| `cancelled` | a draft cancelled with a reason; nothing was ever in stock | |

- One GRN per order, ever (a cancelled one still holds the order). "Create draft GRN" and "Finalize and create GRN"
  are the same server call on the IR or PO; the second only opens the GRN for receiving at once. The draft stage is
  there so the warehouse can be notified of a new GRN (the notifications module, to come).
- `POST /:id/deliveries` enters a delivery; `PUT /:id/deliveries/:deliveryNo` edits one (warehouse, quantities,
  date, invoice number). In a draft nothing moves. Once `partiallyCompleted`, a new delivery goes into stock at once,
  and an edit first checks, one by one, that the stock it takes back is still free (not committed, not on a transfer,
  its serial units in stock and not sold), then moves the difference (`adjusted` movements back, `received` in). No
  approval: a mistake is corrected, but stock that has moved on can't be taken back. Imported deliveries can't be edited.
- Any quantity may arrive. Each line stores ordered and received; short and excess are worked out (`lineBalance`). An
  excess needs a reason on the line (`excessReason`).
- Serial numbers are optional and can be added any time (`POST /:id/serials`) for goods already in stock. `missesSerials`
  on the detail is worked out, not a status. No GRN approval; only the GRN's cancel after stock moved would need one,
  and that isn't allowed at all (a stocked GRN is not cancelled).
- Permissions: `CREATE` (draft), `EDIT` (deliveries), `COMPLETE` (mark partially completed, complete, complete
  incomplete), `CANCEL`, `ADD_SERIALS`.

## Purchase overview

Read only (`PURCHASE_OVERVIEW.VIEW`). An order is an IR with its PO and GRN (no table of its own). Stage and steps:
`purchase-overview.rules.lifecycle.ts`; search and sort: `purchase-overview.service.query.ts`. Changes nothing.

## Creating a document twice

Every document create here takes the `Idempotency-Key` header: a repeated create with the same key returns the
first document and takes no second number or stock (`platform/http/requestKey.ts`).
