# procurement: request, order, receive

| Module | URL | Frontend page | What it is |
|---|---|---|---|
| `internal-requisitions/` | `/api/v1/internal-requisitions` | `pages/InternalRequisitions` | IR: a request to buy products from one supplier |
| `purchase-orders/` | `/api/v1/purchase-orders` | `pages/MoneyDocuments/PurchaseOrders` | PO: the order sent to the supplier (local IRs only) |
| `goods-received-notes/` | `/api/v1/goods-received-notes` | `pages/GoodsReceivedNotes` | GRN: the goods that arrived, in deliveries |
| `purchase-overview/` | `/api/v1/procurement-orders` (old URL, `urlPrefix`) | `pages/PurchaseOverview` | read only: one row per IR with its PO and GRN |

A purchase: **IR → PO → GRN**. An international IR has no PO: its GRN is made from the approved IR.

## Internal requisitions

| Status | Means | Next |
|---|---|---|
| `pending` | saved, waits for approval (or `approved` at once when Admin → Approvals turns approval off) | `approved`, `rejected`, `cancelled` |
| `approved` | may be ordered (PO) or, if international, received (GRN) | `cancelledAfterApproved` |
| `rejected` | has a reason; editing it submits it again (`pending`) | `pending`, `cancelled` |
| `cancelled`, `cancelledAfterApproved` | cancelled with a reason; cancels its PO too | |

- Cancelling is refused once goods were received (`409 GOODS_ALREADY_RECEIVED`, `assertNoGoodsReceived`).
- **Stock / money:** none. Each line stores the product's available stock when saved (`stockInHand`), for reading only.

## Purchase orders

| Status | Means | Next |
|---|---|---|
| `pending` | saved, waits for approval (or `approved` at once) | `approved`, `rejected`, `cancelled` |
| `approved` | sent to the supplier; goods may be received | `completed`, `cancelledAfterApproved` |
| `rejected` | has a reason; editing submits it again | `pending`, `cancelled` |
| `completed` | set by the GRN when every line arrived in full | |
| `cancelled`, `cancelledAfterApproved` | cancelled with a reason; cancels its IR too | |

- One PO per local IR. "Approve & create purchase order" on a pending IR approves the IR in the same transaction.
- Lines are the IR's products only (repriced, discounted, fewer; never others).
- **Money:** amounts by the server, calculation version 1 (`#money/lineAmounts.ts`), VAT rate from settings.
- **Stock:** none.

## Goods received notes

| Status | Means |
|---|---|
| `partiallyCompleted` | goods still to come |
| `finalizedWithoutSerials` | everything arrived; a serial-tracked line still misses serial numbers (blocks nothing) |
| `completed` | everything arrived, serials included |

- One GRN per order. `POST /` records the first delivery, `POST /:id/deliveries` the next ones. No approval.
- **Stock:** every saved delivery puts its goods **on hand at once** in the warehouse the worker picked (`receive`, a
  `StockMovement` with the GRN number). A saved delivery is final; corrections are stock adjustments.
- Serial numbers are optional and can be added any time (`POST /:id/serials`): they record units for goods already in
  stock, so stock figures don't change.
- The status is worked out by the server; the PO becomes `completed` when everything arrived.

## Purchase overview

Read only (`PURCHASE_OVERVIEW.VIEW`). An order is an IR with its PO and GRN (no table of its own). Stage and steps:
`purchase-overview.rules.lifecycle.ts`; search and sort: `purchase-overview.service.query.ts`. Changes nothing.

## Creating a document twice

Every document create here takes the `Idempotency-Key` header: a repeated create with the same key returns the
first document and takes no second number or stock (`platform/http/requestKey.ts`).
