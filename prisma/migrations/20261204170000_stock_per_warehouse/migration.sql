-- The stock model per warehouse, with everything in Main (docs/plans/warehouses.md §3 and step 5b).
--
-- Product.stockInHand becomes stockAvailable (what can still be sold; the same figure as before). Next to it:
-- stockCommitted (sold on a finalized invoice, not yet issued on its delivery note) and stockInTransit (on a stock
-- transfer, from step 7b; 0 until then). What is physically on a shelf is StockLevel.onHand, per product and warehouse.
-- Today's stock goes into Main: onHand(Main) = stock in hand + what finalized invoices sold whose delivery note isn't
-- issued yet (the old system and this one both took stock out at finalizing, while the goods stayed on the shelf until
-- the delivery note). The migration proves at the end that every figure adds up, and fails otherwise.
--
-- hand-written throughout. The new columns on Product, StockMovement, DeliveryNote, GoodsReceivedNoteDelivery and
-- SerialItem land after the audit columns in the database (the tables have data and are referenced, so they aren't
-- recreated; like User.branchId). schema.prisma lists them with the other fields.

DO $$
BEGIN
  IF (SELECT "name" FROM "Warehouse" ORDER BY "id" LIMIT 1) IS DISTINCT FROM 'Main' THEN
    RAISE EXCEPTION 'The first warehouse must be Main; apply 20261204160000_warehouses first';
  END IF;
END $$;

-- What stock in hand was before, to prove at the end that available stock didn't change.
CREATE TEMPORARY TABLE "stock_before" AS SELECT "id", "stockInHand" FROM "Product";

-- ─── Product ───

ALTER TABLE "Product" RENAME COLUMN "stockInHand" TO "stockAvailable";
ALTER TABLE "Product" ADD COLUMN "stockCommitted" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Product" ADD COLUMN "stockInTransit" INTEGER NOT NULL DEFAULT 0;

-- Live stock (20261105090000_product_stock_version): the trigger's WHEN follows the renamed column, but function bodies
-- and the product-change comparison name it as text, so they are written again. Live stock still sends available
-- stock only; step 5d adds the other figures.
DROP TRIGGER "Product_set_stock_version" ON "Product";
CREATE TRIGGER "Product_set_stock_version"
BEFORE UPDATE OF "stockAvailable" ON "Product"
FOR EACH ROW
WHEN (OLD."stockAvailable" IS DISTINCT FROM NEW."stockAvailable")
EXECUTE FUNCTION set_stock_version();

CREATE OR REPLACE FUNCTION notify_stock_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('stock_change', json_build_object(
    'id', NEW."id",
    'stockAvailable', NEW."stockAvailable",
    'stockVersion', NEW."stockVersion"
  )::text);
  RETURN NULL;
END;
$$;

-- A change of stock figures only is not a product change (20261204090000_product_change_ignores_changed_at).
DROP TRIGGER "Product_notify_product_change" ON "Product";
CREATE TRIGGER "Product_notify_product_change"
AFTER UPDATE ON "Product"
FOR EACH ROW
WHEN (
  (to_jsonb(OLD) - 'stockAvailable' - 'stockCommitted' - 'stockInTransit' - 'stockVersion' - 'modifiedBy' - 'modifiedAt' - 'changedAtMs')
    IS DISTINCT FROM (to_jsonb(NEW) - 'stockAvailable' - 'stockCommitted' - 'stockInTransit' - 'stockVersion' - 'modifiedBy' - 'modifiedAt' - 'changedAtMs')
)
EXECUTE FUNCTION notify_document_change('product_change');

-- ─── StockLevel: what is physically in each warehouse ───

-- CreateTable
CREATE TABLE "StockLevel" (
    "productId" TEXT NOT NULL,
    "warehouseId" INTEGER NOT NULL,
    "onHand" INTEGER NOT NULL DEFAULT 0,
    "createdBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "modifiedBy" TEXT,
    "modifiedAt" TIMESTAMPTZ(3),
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "StockLevel_pkey" PRIMARY KEY ("productId","warehouseId"),
    CONSTRAINT "StockLevel_onHand_check" CHECK ("onHand" >= 0)
);

-- CreateIndex
CREATE INDEX "StockLevel_warehouseId_idx" ON "StockLevel"("warehouseId");

-- AddForeignKey
ALTER TABLE "StockLevel" ADD CONSTRAINT "StockLevel_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockLevel" ADD CONSTRAINT "StockLevel_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockLevel" ADD CONSTRAINT "StockLevel_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "StockLevel" ADD CONSTRAINT "StockLevel_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Cache invalidation: notify platform/cache/db-events.plugin.ts on any write to "StockLevel" (as scripts/migrate.ts adds them)
CREATE TRIGGER "StockLevel_notify_change"
AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "StockLevel"
FOR EACH STATEMENT EXECUTE FUNCTION notify_change();

-- ─── StockMovement: which figure moved, and in which warehouse ───

CREATE TYPE "StockMovementKind" AS ENUM ('received', 'committed', 'released', 'issued', 'returned', 'adjusted', 'imported');

ALTER TABLE "StockMovement" ADD COLUMN "kind" "StockMovementKind";
ALTER TABLE "StockMovement" ADD COLUMN "warehouseId" INTEGER;

-- Every movement so far changed stock in hand (now available) in no named warehouse; its kind from its source. A
-- cancelled invoice's movement is "returned" when its delivery note had been issued, else "released".
UPDATE "StockMovement" m SET "kind" = CASE
  WHEN m."goodsReceivedNoteId" IS NOT NULL THEN 'received'
  WHEN m."invoiceId" IS NOT NULL AND m."quantity" < 0 THEN 'committed'
  WHEN m."invoiceId" IS NOT NULL AND EXISTS (
    SELECT 1 FROM "DeliveryNote" d WHERE d."invoiceId" = m."invoiceId" AND d."issuedAt" IS NOT NULL
  ) THEN 'returned'
  WHEN m."invoiceId" IS NOT NULL THEN 'released'
  WHEN m."remarks" = 'Imported from the old system' THEN 'imported'
  ELSE 'adjusted'
END::"StockMovementKind";

ALTER TABLE "StockMovement" ALTER COLUMN "kind" SET NOT NULL;

-- CreateIndex
CREATE INDEX "StockMovement_warehouseId_idx" ON "StockMovement"("warehouseId");

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ─── Where goods went in and out, and where each unit is ───

-- Every delivery so far went into Main. A constant default, then dropped: no table rewrite and no UPDATE firing the GRN
-- live-event trigger. A column can't default to a subquery, hence the dynamic SQL.
DO $$
DECLARE
  main INTEGER := (SELECT "id" FROM "Warehouse" ORDER BY "id" LIMIT 1);
BEGIN
  EXECUTE format('ALTER TABLE "GoodsReceivedNoteDelivery" ADD COLUMN "warehouseId" INTEGER NOT NULL DEFAULT %s', main);
  ALTER TABLE "GoodsReceivedNoteDelivery" ALTER COLUMN "warehouseId" DROP DEFAULT;
  -- Every issued delivery note was issued from Main; the others (draft, or cancelled before issuing) from none yet.
  EXECUTE format('ALTER TABLE "DeliveryNote" ADD COLUMN "warehouseId" INTEGER DEFAULT %s', main);
  ALTER TABLE "DeliveryNote" ALTER COLUMN "warehouseId" DROP DEFAULT;
END $$;

-- The notes that weren't issued lose the default. Without their live-event trigger: no one's view of a note changes.
ALTER TABLE "DeliveryNote" DISABLE TRIGGER "DeliveryNote_notify_delivery_note_change";
UPDATE "DeliveryNote" SET "warehouseId" = NULL WHERE "issuedAt" IS NULL;
ALTER TABLE "DeliveryNote" ENABLE TRIGGER "DeliveryNote_notify_delivery_note_change";

ALTER TABLE "DeliveryNote" ADD CONSTRAINT "DeliveryNote_issued_warehouse_check" CHECK ("issuedAt" IS NULL OR "warehouseId" IS NOT NULL);

-- CreateIndex
CREATE INDEX "DeliveryNote_warehouseId_idx" ON "DeliveryNote"("warehouseId");
CREATE INDEX "GoodsReceivedNoteDelivery_warehouseId_idx" ON "GoodsReceivedNoteDelivery"("warehouseId");

-- AddForeignKey
ALTER TABLE "DeliveryNote" ADD CONSTRAINT "DeliveryNote_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "GoodsReceivedNoteDelivery" ADD CONSTRAINT "GoodsReceivedNoteDelivery_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SerialItem" ADD COLUMN "warehouseId" INTEGER;

-- CreateIndex
CREATE INDEX "SerialItem_warehouseId_idx" ON "SerialItem"("warehouseId");

-- AddForeignKey
ALTER TABLE "SerialItem" ADD CONSTRAINT "SerialItem_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ─── Today's stock into Main ───

-- Sold, not yet issued: committed. The goods are still on the shelf.
UPDATE "Product" p SET "stockCommitted" = c."quantity"
FROM (
  SELECT ii."productId", SUM(ii."quantity")::INTEGER AS "quantity"
  FROM "InvoiceItem" ii
  JOIN "Invoice" i ON i."id" = ii."invoiceId"
  JOIN "DeliveryNote" d ON d."invoiceId" = i."id"
  WHERE NOT ii."isDeleted" AND i."status" = 'finalized' AND d."status" = 'draft'
  GROUP BY ii."productId"
) c
WHERE p."id" = c."productId";

INSERT INTO "StockLevel" ("productId", "warehouseId", "onHand")
SELECT p."id", (SELECT "id" FROM "Warehouse" ORDER BY "id" LIMIT 1), p."stockAvailable" + p."stockCommitted"
FROM "Product" p
WHERE p."stockAvailable" + p."stockCommitted" > 0;

-- The opening balance of Main, so each product's movements in Main start from it.
INSERT INTO "StockMovement" ("productId", "kind", "warehouseId", "quantity", "balanceAfter", "remarks")
SELECT "productId", 'imported', "warehouseId", "onHand", "onHand", 'Opening stock in Main (stock moved to warehouses)'
FROM "StockLevel";

-- Units on a shelf are in Main: in stock, or sold on an invoice whose delivery note isn't issued yet.
UPDATE "SerialItem" s SET "warehouseId" = (SELECT "id" FROM "Warehouse" ORDER BY "id" LIMIT 1)
WHERE NOT s."isDeleted" AND (
  s."status" = 'inStock'
  OR (s."status" = 'sold' AND EXISTS (SELECT 1 FROM "DeliveryNote" d WHERE d."invoiceId" = s."invoiceId" AND d."status" = 'draft'))
);

-- Imported units beyond a product's stock are test data (decided by the owner, 2026-12-04): the old system's serial
-- lists held more units than its stock. The extra units in stock leave it (removed, each with a movement), the oldest
-- first and never one scanned on a draft invoice, so units never outnumber the stock on the shelf.
CREATE TEMPORARY TABLE "units_beyond_stock" AS
SELECT ranked."id"
FROM (
  SELECT s."id", s."productId",
         ROW_NUMBER() OVER (PARTITION BY s."productId" ORDER BY s."createdAt", s."id") AS "n"
  FROM "SerialItem" s
  WHERE s."warehouseId" IS NOT NULL AND s."status" = 'inStock'
    AND NOT EXISTS (
      SELECT 1 FROM "InvoiceSerialItem" x WHERE x."serialItemId" = s."id" AND x."releasedAt" IS NULL AND NOT x."isDeleted"
    )
) ranked
JOIN (
  SELECT u."productId", COUNT(*) - COALESCE(MAX(l."onHand"), 0) AS "extra"
  FROM "SerialItem" u
  LEFT JOIN "StockLevel" l ON l."productId" = u."productId" AND l."warehouseId" = u."warehouseId"
  WHERE u."warehouseId" IS NOT NULL
  GROUP BY u."productId"
) excess ON excess."productId" = ranked."productId"
WHERE ranked."n" <= excess."extra";

INSERT INTO "SerialItemMovement" ("serialItemId", "fromStatus", "toStatus", "remarks")
SELECT "id", 'inStock', 'removed', 'Test data: more units than stock when stock moved to warehouses'
FROM "units_beyond_stock";

UPDATE "SerialItem" SET "status" = 'removed', "warehouseId" = NULL
WHERE "id" IN (SELECT "id" FROM "units_beyond_stock");

DROP TABLE "units_beyond_stock";

-- ─── Rules ───

ALTER TABLE "Product" ADD CONSTRAINT "Product_stock_check"
  CHECK ("stockAvailable" >= 0 AND "stockCommitted" >= 0 AND "stockInTransit" >= 0);

-- Proof (§3 "the one rule that keeps stock right"): the migration fails unless every figure adds up.
DO $$
DECLARE
  broken TEXT;
BEGIN
  SELECT string_agg(p."sku", ', ') INTO broken
  FROM "Product" p
  JOIN "stock_before" b ON b."id" = p."id"
  WHERE p."stockAvailable" <> b."stockInHand"
     OR p."stockInTransit" <> 0
     OR p."stockAvailable" <> COALESCE((SELECT SUM(l."onHand") FROM "StockLevel" l WHERE l."productId" = p."id"), 0) - p."stockCommitted";
  IF broken IS NOT NULL THEN
    RAISE EXCEPTION 'Stock doesn''t add up for: %', broken;
  END IF;

  SELECT string_agg(crowded."sku", ', ') INTO broken
  FROM (
    SELECT p."sku"
    FROM "SerialItem" s
    JOIN "Product" p ON p."id" = s."productId"
    LEFT JOIN "StockLevel" l ON l."productId" = s."productId" AND l."warehouseId" = s."warehouseId"
    WHERE s."warehouseId" IS NOT NULL
    GROUP BY p."sku", s."warehouseId"
    HAVING COUNT(*) > COALESCE(MAX(l."onHand"), 0)
  ) crowded;
  IF broken IS NOT NULL THEN
    RAISE EXCEPTION 'More units than stock on the shelf for: %', broken;
  END IF;
END $$;

DROP TABLE "stock_before";
