-- hand-written: live stock carries every stock figure (warehouses plan, step 5d). No data changes.

-- The version goes up when any of the product's stock figures changes, not only available stock: issuing a delivery
-- note changes committed (and on hand) but not available, and its watchers must still hear of it. Every movement
-- (modules/stock) changes at least one of these columns, and writes StockLevel before Product, so on hand per
-- warehouse is already current when the notification below reads it.
DROP TRIGGER "Product_set_stock_version" ON "Product";
CREATE TRIGGER "Product_set_stock_version"
BEFORE UPDATE OF "stockAvailable", "stockCommitted", "stockInTransit" ON "Product"
FOR EACH ROW
WHEN ((OLD."stockAvailable", OLD."stockCommitted", OLD."stockInTransit")
  IS DISTINCT FROM (NEW."stockAvailable", NEW."stockCommitted", NEW."stockInTransit"))
EXECUTE FUNCTION set_stock_version();

-- The payload is an item of GET /api/v1/stock (modules/stock/stock.schema.ts): on hand only for the warehouses that
-- hold some, in warehouse id order. A few warehouses keep it far below pg_notify's 8,000-byte limit.
CREATE OR REPLACE FUNCTION notify_stock_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('stock_change', json_build_object(
    'id', NEW."id",
    'stockAvailable', NEW."stockAvailable",
    'stockCommitted', NEW."stockCommitted",
    'stockInTransit', NEW."stockInTransit",
    'stockOnHand', COALESCE(
      (SELECT json_agg(json_build_object('warehouseId', l."warehouseId", 'onHand', l."onHand") ORDER BY l."warehouseId")
       FROM "StockLevel" l
       WHERE l."productId" = NEW."id" AND l."onHand" > 0),
      '[]'::json),
    'stockVersion', NEW."stockVersion"
  )::text);
  RETURN NULL;
END;
$$;
