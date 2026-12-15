-- hand-written: serial numbers optional at stocking (docs/plans/serial-numbers.md §C). Adds two columns, renames one
-- enum value and moves rows to the new rules; nothing is removed.

-- Each invoice line and repair part keeps the tracking type its product had when it was made, so a product's tracking
-- type can change without changing a document already made. Existing lines take their product's type of today.
ALTER TABLE "InvoiceItem" ADD COLUMN "trackingType" "TrackingType";
UPDATE "InvoiceItem" i SET "trackingType" = p."trackingType" FROM "Product" p WHERE p.id = i."productId";
ALTER TABLE "InvoiceItem" ALTER COLUMN "trackingType" SET NOT NULL;

ALTER TABLE "RepairPart" ADD COLUMN "trackingType" "TrackingType";
UPDATE "RepairPart" r SET "trackingType" = p."trackingType" FROM "Product" p WHERE p.id = r."productId";
ALTER TABLE "RepairPart" ALTER COLUMN "trackingType" SET NOT NULL;

-- Serial numbers no longer hold a GRN open: "need serial numbers" becomes "finalized without S/Ns", and comes after
-- goods still to come.
ALTER TYPE "GoodsReceivedNoteStatus" RENAME VALUE 'needSerialNumbers' TO 'finalizedWithoutSerials';
UPDATE "GoodsReceivedNote" g SET status = 'partiallyCompleted'
WHERE g.status = 'finalizedWithoutSerials'
  AND EXISTS (
    SELECT 1 FROM "GoodsReceivedNoteItem" i
    WHERE i."goodsReceivedNoteId" = g.id AND NOT i."isDeleted" AND i."receivedQuantity" < i."orderedQuantity"
  );

-- Stock transfers move quantities only. A unit a transfer sent and hasn't received is with the company again, in the
-- warehouse the transfer takes it to: in stock, or sold when its line moves an invoice's stock. Recorded as a movement.
WITH travelling AS (
  SELECT s.id, t.id AS "stockTransferId", t."toWarehouseId",
         (CASE WHEN s."invoiceId" IS NULL THEN 'inStock' ELSE 'sold' END)::"SerialItemStatus" AS "toStatus"
  FROM "SerialItem" s
  JOIN "StockTransferSerialItem" ts ON ts."serialItemId" = s.id AND ts."receiptId" IS NULL AND NOT ts."isDeleted"
  JOIN "StockTransferItem" ti ON ti.id = ts."stockTransferItemId"
  JOIN "StockTransfer" t ON t.id = ti."stockTransferId"
  WHERE s.status = 'inTransit' AND NOT s."isDeleted"
), moved AS (
  UPDATE "SerialItem" s SET status = u."toStatus", "warehouseId" = u."toWarehouseId", "modifiedAt" = now()
  FROM travelling u WHERE u.id = s.id
  RETURNING s.id
)
INSERT INTO "SerialItemMovement" ("serialItemId", "fromStatus", "toStatus", "stockTransferId", "remarks")
SELECT id, 'inTransit', "toStatus", "stockTransferId", 'Stock transfers no longer carry serial numbers' FROM travelling;
