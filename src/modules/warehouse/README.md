# warehouse: where goods are and how many

| Module | URL | Frontend page | What it is |
|---|---|---|---|
| `stock/` | `/api/v1/stock` | product pages (`pages/Products`), live stock everywhere | the stock figures and every movement; **the only code that changes stock** |
| `stock-transfers/` | `/api/v1/stock-transfers` | `pages/StockTransfers` | moving stock from one warehouse to another |
| `serial-items/` | `/api/v1/serial-items` | `pages/SerialItems` | serial-numbered units and their history |
| `warehouses/` | `/api/v1/warehouses` | Admin → Warehouses (`pages/Admin`) | the places stock is kept (`Main`, `Replacement`, …) |

## The stock figures

| Figure | Where | Means |
|---|---|---|
| `onHand` | `StockLevel`, per warehouse | physically on the shelf |
| `reserved` | `StockLevel`, per warehouse | on hand, but on a stock transfer not yet sent |
| `stockCommitted` | `Product` | sold on a finalized invoice (or held for a repair), not yet issued |
| `stockInTransit` | `Product` | sent on a transfer, not yet received |
| `stockAvailable` | `Product` | what can still be sold: Σ on hand − committed − Σ reserved |

- Only `stock.service.ts` changes these, through its movement functions (`receive`, `commit`, `release`, `issue`,
  `returnIssued`, `adjust`, `unissue`, `reserve`, `unreserve`, `reserveForInvoice`, `unreserveForInvoice`, `send`,
  `receiveTransfer`, `receiveForInvoice`). Each one writes a `StockMovement` and refuses any figure below zero
  (`409 NOT_ENOUGH_STOCK`). It writes `StockLevel` before `Product`; the product update sends the live `stock` event.
- `GET /stock/check` lists any product whose figures don't add up. It should always be empty.
- A serial unit is a record of one piece of stock, never a stock figure.

**Who moves stock:**

| Action | Module | Movement |
|---|---|---|
| GRN delivery saved | procurement/goods-received-notes | `receive`: on hand up |
| Invoice finalized | sales/invoices | `commit`: available down, committed up |
| Invoice cancelled | sales/invoices | `release` (not issued yet) or `returnIssued` (issued) |
| Delivery note issued | sales/delivery-notes | `issue`: on hand and committed down |
| Stock adjustment | master-data/products | `adjust`: on hand up or down |
| Repair parts held / completed / reopened | after-sales/repairs | `commit` / `issue` / `unissue` |
| Warranty invoice finalized / reversed | after-sales/warranty-invoices | as a sales invoice (`invoices.service.stock.ts`) |
| Transfer made / sent / received | warehouse/stock-transfers | `reserve` / `send` / `receiveTransfer` |

## Stock transfers

| Status | Means | Next |
|---|---|---|
| `pending` | saved; its lines are **reserved** in the source warehouse at once | `approved`, `rejected`, `cancelled` |
| `approved` | approved (or at once when Admin → Approvals turns approval off) | `inTransit`, `cancelled` |
| `rejected` | reservation given back; editing submits it again | `pending`, `cancelled` |
| `inTransit` | a shipment was sent: out of the source, in transit | `completed` |
| `completed` | every line fully sent and received | |
| `cancelled` | only before anything is sent; the reservation is given back | |

- Shipments (`POST /:id/shipments`) and receipts (`POST /:id/receipts`) move quantities only; no serial numbers.
- A line with `invoiceId` moves that invoice's committed stock: it stays committed the whole way, and its delivery
  note can't be verified or issued until it is received (`invoiceStockOnTransfers`).

## Serial items

- Every unit of a serial-tracked product is a `SerialItem` (in stock, sold, used for a repair, removed) with its
  history (`SerialItemMovement`). Serials are unique across units and accessory serials, ignoring case.
- Every rule about units is in `serial-items.service.units.ts`: read it before changing anything about units.
- `PATCH /:id` corrects a typo (recorded). Units are added by GRNs, stock adjustments and invoice scans, not here.

## Warehouses

Read with any session; changes need `WAREHOUSES.*`. A warehouse holding stock or units, or one an open transfer uses,
can't be deleted. Not tied to branches: the worker picks one wherever goods are handled.

## Creating a document twice

Every document create here takes the `Idempotency-Key` header: a repeated create with the same key returns the
first document and takes no second number or stock (`platform/http/requestKey.ts`).
