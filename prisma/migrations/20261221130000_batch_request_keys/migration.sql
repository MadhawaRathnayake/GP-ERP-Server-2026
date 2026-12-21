-- Idempotent warehouse batches (platform/http/requestKey.ts): a GRN delivery, transfer shipment or receipt keeps the
-- Idempotency-Key of the request that saved it, unique, so a repeated save isn't recorded twice. Only adds nullable
-- columns and indexes.

ALTER TABLE "GoodsReceivedNoteDelivery" ADD COLUMN "requestKey" TEXT;
CREATE UNIQUE INDEX "GoodsReceivedNoteDelivery_requestKey_key" ON "GoodsReceivedNoteDelivery"("requestKey");

ALTER TABLE "StockTransferShipment" ADD COLUMN "requestKey" TEXT;
CREATE UNIQUE INDEX "StockTransferShipment_requestKey_key" ON "StockTransferShipment"("requestKey");

ALTER TABLE "StockTransferReceipt" ADD COLUMN "requestKey" TEXT;
CREATE UNIQUE INDEX "StockTransferReceipt_requestKey_key" ON "StockTransferReceipt"("requestKey");
