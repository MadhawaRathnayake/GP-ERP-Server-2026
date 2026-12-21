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
| `active` | being worked on; the only status that can be edited or deleted | `paymentConfirmed`, `creditConfirmed`, `cancelled` |
| `paymentConfirmed` / `creditConfirmed` | the customer agreed; an invoice may now be made | back to `active`, `cancelledAfterPayment` / `cancelledAfterCredit`, `invoiceCreated` |
| `cancelled`, `cancelledAfterPayment`, `cancelledAfterCredit` | cancelled (the name says from where) | reopen |
| `autoCancelled` | set by the server: active and untouched for 3 months (`quotations.service.expiry.ts`) | reopen |
| `invoiceCreated` | an invoice was made from it; nothing can change any more (`409 QUOTATION_INVOICED`) | back to its status before, if the invoice is cancelled |

- `PATCH /:id` needs only `QUOTATIONS.VIEW` on the route; each change needs its own key, checked in the service
  (`quotations.rules.permissions.ts`): `EDIT`, `CONFIRM_PAYMENT`, `CONFIRM_CREDIT`, `CANCEL`, `REOPEN`, `UNDO_CONFIRMATION`.
- **Money:** the server works out every amount (`#money/documentAmounts.ts`, calculation version 2). The client sends
  `expectedGrandTotal` only as a check (`409 TOTALS_CHANGED`). Each line keeps the product's cost and the VAT rate.
- **Stock:** none.

## Invoices (sales)

| Status | Means | Next |
|---|---|---|
| `draft` | numbered `IN…-draft`; lines and payment can be edited; units are scanned | `finalized`, `cancelled` |
| `finalized` | final number `IN…`; the goods are sold | `cancelledAfterFinalized` (needs `INVOICES.CANCEL_FINALIZED` too) |
| `cancelled`, `cancelledAfterFinalized` | cancelled; the quotation gets back its status before | |

- Made from a payment- or credit-confirmed quotation (`POST /`, at most one live invoice per quotation) or without one
  (`POST /direct`, `INVOICES.CREATE_DIRECT`).
- **Stock:** finalizing **commits** the goods (no longer available, still on the shelf) and makes the draft delivery
  note (`invoices.service.stock.ts`). Cancelling a finalized one releases them, or returns them to the warehouse if the
  note was already issued. Nothing can be invoiced beyond available stock (`409 INSUFFICIENT_STOCK`).
- **Serial units:** scanned on the draft (`POST /:id/serials/scan`, `invoices.service.serials.ts`), sold on finalize.
- **Money:** amounts as on quotations (`invoices.service.lines.ts`).
- `GET /invoices/find` (`invoices.service.find.ts`) finds the invoice an item was sold on, for after-sales screens.
- Repair and warranty invoices are also `Invoice` rows but have their own modules (see `after-sales/`); these routes
  refuse them (`409 REPAIR_INVOICE`, `409 WARRANTY_INVOICE`). Imported old invoices are read only.

## Delivery notes

| Status | Means |
|---|---|
| `draft` | made when its invoice is finalized (`DN…-draft`); waits for a verifier and an issuer |
| `issued` | the issuer was set: final `DN…` number, goods left the warehouse |
| `cancelled` | its invoice was cancelled |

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
