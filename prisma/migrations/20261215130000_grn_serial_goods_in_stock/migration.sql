-- hand-written: serial numbers optional at stocking (docs/plans/serial-numbers.md §C), part two. Only adds stock.
--
-- Before 20261215120000_serials_optional, a GRN delivery put a serial-tracked product in stock one unit at a time, as
-- its serial was added. Now a delivery puts every product in stock at once and serials are added later without moving
-- stock, so goods delivered before that change whose serials were never added would never come into stock. This puts
-- them in, in the warehouse they were delivered to, each with a "received" stock movement on its GRN, as receive() in
-- modules/stock does. Deliveries made after the change are left out: they put their goods in stock themselves.
WITH changed AS (
  SELECT started_at AS at FROM _prisma_migrations WHERE migration_name = '20261215120000_serials_optional'
), missing AS (
  SELECT d."goodsReceivedNoteId", g."grnNumber", d."warehouseId", di."productId", d.id AS "deliveryId",
         di.quantity - (
           SELECT COUNT(*) FROM "SerialItem" s
           WHERE s."goodsReceivedNoteDeliveryId" = d.id AND s."productId" = di."productId" AND s."createdAt" < changed.at
         )::int AS quantity
  FROM "GoodsReceivedNoteDeliveryItem" di
  JOIN "GoodsReceivedNoteDelivery" d ON d.id = di."deliveryId"
  JOIN "GoodsReceivedNote" g ON g.id = d."goodsReceivedNoteId"
  JOIN "Product" p ON p.id = di."productId"
  CROSS JOIN changed
  WHERE p."trackingType" = 'serial' AND NOT d."isImported" AND NOT d."isDeleted" AND NOT di."isDeleted"
    AND d."createdAt" < changed.at
), added AS (
  SELECT * FROM missing WHERE quantity > 0
), per_level AS (
  SELECT "productId", "warehouseId", SUM(quantity)::int AS quantity FROM added GROUP BY "productId", "warehouseId"
), levels AS (
  INSERT INTO "StockLevel" ("productId", "warehouseId", "onHand")
  SELECT "productId", "warehouseId", quantity FROM per_level
  ON CONFLICT ("productId", "warehouseId") DO UPDATE SET "onHand" = "StockLevel"."onHand" + EXCLUDED."onHand", "modifiedAt" = now()
  RETURNING "productId"
), products AS (
  UPDATE "Product" p SET "stockAvailable" = p."stockAvailable" + t.quantity, "modifiedAt" = now()
  FROM (SELECT "productId", SUM(quantity)::int AS quantity FROM added GROUP BY "productId") t
  WHERE p.id = t."productId"
  RETURNING p.id
)
-- Every statement of this WITH sees the rows as they were before it, so balanceAfter is on hand before plus the
-- deliveries added so far.
INSERT INTO "StockMovement" ("productId", "kind", "warehouseId", "quantity", "balanceAfter", "reference", "goodsReceivedNoteId", "remarks")
SELECT a."productId", 'received', a."warehouseId", a.quantity,
       COALESCE(l."onHand", 0) + SUM(a.quantity) OVER (PARTITION BY a."productId", a."warehouseId" ORDER BY a."deliveryId"),
       a."grnNumber", a."goodsReceivedNoteId",
       'Received before serial numbers became optional; put in stock without them'
FROM added a
LEFT JOIN "StockLevel" l ON l."productId" = a."productId" AND l."warehouseId" = a."warehouseId";
