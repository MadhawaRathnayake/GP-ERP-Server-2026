-- The stock transfer tables (20261204190000_stock_transfers) were written by hand and missed the notify_change trigger
-- that scripts/migrate.ts adds to every table, so a write to them never cleared the cached GET /stock-transfers
-- responses (the list and count stayed as first cached). No data changes.

-- Cache invalidation: notify platform/cache/db-events.plugin.ts on any write to "StockTransfer" (added by scripts/migrate.ts)
CREATE TRIGGER "StockTransfer_notify_change"
AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "StockTransfer"
FOR EACH STATEMENT EXECUTE FUNCTION notify_change();

-- Cache invalidation: notify platform/cache/db-events.plugin.ts on any write to "StockTransferItem" (added by scripts/migrate.ts)
CREATE TRIGGER "StockTransferItem_notify_change"
AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "StockTransferItem"
FOR EACH STATEMENT EXECUTE FUNCTION notify_change();

-- Cache invalidation: notify platform/cache/db-events.plugin.ts on any write to "StockTransferShipment" (added by scripts/migrate.ts)
CREATE TRIGGER "StockTransferShipment_notify_change"
AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "StockTransferShipment"
FOR EACH STATEMENT EXECUTE FUNCTION notify_change();

-- Cache invalidation: notify platform/cache/db-events.plugin.ts on any write to "StockTransferShipmentItem" (added by scripts/migrate.ts)
CREATE TRIGGER "StockTransferShipmentItem_notify_change"
AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "StockTransferShipmentItem"
FOR EACH STATEMENT EXECUTE FUNCTION notify_change();

-- Cache invalidation: notify platform/cache/db-events.plugin.ts on any write to "StockTransferReceipt" (added by scripts/migrate.ts)
CREATE TRIGGER "StockTransferReceipt_notify_change"
AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "StockTransferReceipt"
FOR EACH STATEMENT EXECUTE FUNCTION notify_change();

-- Cache invalidation: notify platform/cache/db-events.plugin.ts on any write to "StockTransferReceiptItem" (added by scripts/migrate.ts)
CREATE TRIGGER "StockTransferReceiptItem_notify_change"
AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "StockTransferReceiptItem"
FOR EACH STATEMENT EXECUTE FUNCTION notify_change();

-- Cache invalidation: notify platform/cache/db-events.plugin.ts on any write to "StockTransferSerialItem" (added by scripts/migrate.ts)
CREATE TRIGGER "StockTransferSerialItem_notify_change"
AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "StockTransferSerialItem"
FOR EACH STATEMENT EXECUTE FUNCTION notify_change();
