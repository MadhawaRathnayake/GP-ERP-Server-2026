-- hand-written: trigram indexes for finding the invoice an item was sold on (GET /invoices/find, invoices.find.ts).
-- It matches a unit's serial, its pallet and its accessories' serials with ILIKE, whole or in part, which a b-tree
-- index can't serve. The Serial numbers page's search (`contains`) uses them too. pg_trgm exists since
-- 20261114090300_indexes. Indexes only, no data change.

CREATE INDEX "SerialItem_serialNumber_trgm_idx" ON "SerialItem" USING GIN ("serialNumber" gin_trgm_ops);
CREATE INDEX "SerialItem_palletNumber_trgm_idx" ON "SerialItem" USING GIN ("palletNumber" gin_trgm_ops);
CREATE INDEX "SerialItemAccessory_serialNumber_trgm_idx" ON "SerialItemAccessory" USING GIN ("serialNumber" gin_trgm_ops);
