# sales: quote, invoice, deliver

| Module | URL | Frontend page | What it is |
|---|---|---|---|
| `quotations/` | `/api/v1/quotations` | `pages/MoneyDocuments/Quotations` | a price offer to a customer; the start of a sale |
| `invoices/` | `/api/v1/invoices` | `pages/MoneyDocuments/Invoices` | the sales invoice; finalizing it sells the goods |
| `delivery-notes/` | `/api/v1/delivery-notes` | `pages/DeliveryNotes` | the goods of a finalized invoice leaving the warehouse |
| `sales-overview/` | `/api/v1/sales-orders` (old URL, `urlPrefix`) | `pages/SalesOverview` | read only: one row per sale, from quotation to delivery |

A sale: **quotation → invoice → delivery note**. Every quotation or direct invoice makes a `SalesOrder` (number `SO…`)
in the same transaction; the sales overview reads it.

## Quotations

| Status | Means | Next |
|---|---|---|
| `active` | being worked on; with `expired`, the only status that can be edited or deleted | `paymentConfirmed`, `creditConfirmed`, `cancelled` |
| `paymentConfirmed` / `creditConfirmed` | the customer agreed; an invoice may now be made | back to `active`, `cancelledAfterPayment` / `cancelledAfterCredit`, `invoiceCreated` |
| `cancelled`, `cancelledAfterPayment`, `cancelledAfterCredit` | cancelled (the name says from where) | reopen |
| `expired` | set by the server: active and untouched for 3 days (`quotations.service.expiry.ts`). Only a mark: it is edited, confirmed and cancelled like `active` | `paymentConfirmed`, `creditConfirmed`, `cancelled`, back to `active` (reopen) |
| `invoiceCreated` | an invoice was made from it (the quotation's last step); nothing else can change (`409 QUOTATION_INVOICED`) | `cancelledAfterFinalized`, only once every invoice made from it is cancelled (`409 INVOICE_NOT_CANCELLED`) |
| `cancelledAfterFinalized` | cancelled after its invoice was cancelled; never reopened | |

Cancelling the invoice never changes the quotation: it stays `invoiceCreated` until someone cancels it, and a new sale
needs a new quotation (`docs/decisions/document-lifecycles.md`).

- `PATCH /:id` needs only `QUOTATIONS.VIEW` on the route; each change needs its own key, checked in the service
  (`quotations.rules.permissions.ts`): `EDIT`, `CONFIRM_PAYMENT`, `CONFIRM_CREDIT`, `CANCEL`, `REOPEN`, `UNDO_CONFIRMATION`.
- **Cancel reason:** cancelling needs `cancelReason` (400 without; refused on any other change) and stores it with
  `cancelledBy` / `cancelledAt`; expiry stores "No activity for 3 days". Reopening keeps them (the last cancel).
- **Money:** the server works out every amount (`#money/documentAmounts.ts`, calculation version 2). The client sends
  `expectedGrandTotal` only as a check (`409 TOTALS_CHANGED`). Each line keeps the product's cost and the VAT rate.
- **Stock:** none.

## Invoices (sales)

| Status | Means | Next |
|---|---|---|
| `draft` | numbered `IN…-draft`; lines and payment can be edited; units are scanned | `prepared` (a sale), `finalized` (a service invoice), `cancelled` |
| `prepared` | a sale's units all scanned and its item preparer added; still editable (changing lines or taking a unit off sends it back to `draft`) | `finalized`, `cancelledAfterPrepared` |
| `finalized` | final number `IN…`; the stock is committed and the draft delivery note made | `cancelledAfterFinalized`, only once its delivery note is cancelled |
| `cancelled`, `cancelledAfterPrepared`, `cancelledAfterFinalized` | cancelled (the name says from where); the quotation doesn't change | |

`paymentConfirmed` / `creditConfirmed` are used only by repair invoices (`after-sales/repair-invoices`).

- Made from a payment- or credit-confirmed quotation (`POST /`, at most one live invoice per quotation) or without one
  (`POST /direct`, `INVOICES.CREATE_DIRECT`).
- **Stock:** finalizing **commits** the goods (no longer available, still on the shelf) and makes the draft delivery
  note (`invoices.service.stock.ts`). Cancelling a finalized one (its note cancelled first) releases them; goods that
  left on an issued note are never brought back by a cancel. Nothing can be invoiced beyond available stock (`409 INSUFFICIENT_STOCK`).
- **Serial units:** scanned on the draft (`POST /:id/serials/scan`, `invoices.service.serials.ts`), sold on finalize.
- **Item preparer:** picked from the ITEM_PREPARER dropdown (`POST /:id/item-preparer`, `INVOICES.SET_PREPARER`) once
  every serial unit is scanned (`409 SERIALS_MISSING`); it makes the invoice `prepared`. A sale is finalized only when
  prepared (`409 ITEM_PREPARER_REQUIRED`).
- **Cancelling** needs a reason (`cancelReason`). A draft or prepared invoice moved no stock and is cancelled at once,
  with no approval. A finalized one is refused while its delivery note is live (`409 DELIVERY_NOTE_NOT_CANCELLED`:
  "Delivery note … has already been created. Cancel it before cancelling this invoice."). Then, when Admin → Approvals
  says invoice cancellations need approval (`INVOICE_CANCELLATIONS`), `POST /:id/cancel` only asks (`cancelRequestedBy`
  / `At`; nothing moves; `409 INVOICE_CANCEL_REQUESTED` meanwhile); `/cancel/approve` (`INVOICES.APPROVE_CANCEL` plus
  `CANCEL_FINALIZED`) cancels it, `/cancel/reject` (`REJECT_CANCEL`, with a reason) clears the request, and the one who
  asked may `/cancel/withdraw` it. Otherwise it is cancelled at once (`CANCEL_FINALIZED`, an automatic approval).
- **New delivery note:** `POST /:id/delivery-note` (`INVOICES.CREATE_DELIVERY_NOTE`) makes a new draft note for a
  finalized invoice whose note was cancelled (`409 DELIVERY_NOTE_EXISTS` while one is live). Nothing moves; the
  invoice's status doesn't change. The API's `deliveryNote` is always the latest note. Decisions are `Approval` rows, in the detail's `cancelApprovals`; `?cancelRequested=true` lists the waiting ones.
- **Money:** amounts as on quotations (`invoices.service.lines.ts`).
- `GET /invoices/find` (`invoices.service.find.ts`) finds the invoice an item was sold on, for after-sales screens.
- Repair and warranty invoices are also `Invoice` rows but have their own modules (see `after-sales/`); these routes
  refuse them (`409 REPAIR_INVOICE`, `409 WARRANTY_INVOICE`). Imported old invoices are read only.

## Delivery notes

| Status | Means |
|---|---|
| `draft` | made when its invoice is finalized (`DN…-draft`); waits for a verifier and an issuer |
| `issued` | the issuer was set: final `DN…` number, goods left the warehouse |
| `delivered` | confirmed delivered (`POST /:id/delivered`); no stock moves |
| `cancelled` | a draft cancelled by mistake (`POST /:id/cancel { reason }`, `DELIVERY_NOTES.CANCEL`), or, before these rules, with its invoice |

- **Cancel:** only a draft (`409 DELIVERY_NOTE_MOVED_GOODS` for an issued or delivered note: goods that left are
  corrected by a return, never a cancel). Nothing moves: the invoice stays finalized with its stock committed, and gets
  a new note through `POST /invoices/:id/delivery-note`. A warranty claim's note goes with its warranty invoice
  (`409 WARRANTY_DELIVERY_NOTE`). At most one live note per invoice (`DeliveryNote_invoiceId_live_key`).

- `POST /:id/verifier { userId, warehouseId }` picks the item verifier and the warehouse the goods leave from.
- `POST /:id/issuer { userId }` **issues** the note. The issuer must differ from the verifier where the warehouse says
  so (`Warehouse.separateVerifierAndIssuer`).
- **Stock:** issuing takes the goods out (on hand and committed go down) and the sold units leave the company. Refused
  while some of the invoice's goods are on a stock transfer (`409 INVOICE_STOCK_ON_TRANSFER`) or the warehouse doesn't
  hold them (`409 NOT_ENOUGH_STOCK`). For a warranty invoice, issuing also issues the claim.

## Sales overview

Read only (`SALES_OVERVIEW.VIEW`). Each order's documents, amount, `stage` and `steps` are worked out on every read
(`sales-overview.rules.lifecycle.ts`); search and sort are one SQL query (`sales-overview.service.query.ts`,
`sales-overview.rules.search.ts`). Changes nothing.

## Creating a document twice

Every document create here takes the `Idempotency-Key` header: a repeated create with the same key returns the
first document and takes no second number or stock (`platform/http/requestKey.ts`).
