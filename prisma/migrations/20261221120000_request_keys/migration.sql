-- Idempotent document creates (platform/http/requestKey.ts): each document keeps the Idempotency-Key of the request
-- that made it, unique, so a repeated create returns the first document. Only adds nullable columns and indexes.

ALTER TABLE "Quotation" ADD COLUMN "requestKey" TEXT;
CREATE UNIQUE INDEX "Quotation_requestKey_key" ON "Quotation"("requestKey");

ALTER TABLE "Invoice" ADD COLUMN "requestKey" TEXT;
CREATE UNIQUE INDEX "Invoice_requestKey_key" ON "Invoice"("requestKey");

ALTER TABLE "InternalRequisition" ADD COLUMN "requestKey" TEXT;
CREATE UNIQUE INDEX "InternalRequisition_requestKey_key" ON "InternalRequisition"("requestKey");

ALTER TABLE "PurchaseOrder" ADD COLUMN "requestKey" TEXT;
CREATE UNIQUE INDEX "PurchaseOrder_requestKey_key" ON "PurchaseOrder"("requestKey");

ALTER TABLE "GoodsReceivedNote" ADD COLUMN "requestKey" TEXT;
CREATE UNIQUE INDEX "GoodsReceivedNote_requestKey_key" ON "GoodsReceivedNote"("requestKey");

ALTER TABLE "StockTransfer" ADD COLUMN "requestKey" TEXT;
CREATE UNIQUE INDEX "StockTransfer_requestKey_key" ON "StockTransfer"("requestKey");

ALTER TABLE "RepairReceivedNote" ADD COLUMN "requestKey" TEXT;
CREATE UNIQUE INDEX "RepairReceivedNote_requestKey_key" ON "RepairReceivedNote"("requestKey");

ALTER TABLE "Repair" ADD COLUMN "requestKey" TEXT;
CREATE UNIQUE INDEX "Repair_requestKey_key" ON "Repair"("requestKey");

ALTER TABLE "Troubleshoot" ADD COLUMN "requestKey" TEXT;
CREATE UNIQUE INDEX "Troubleshoot_requestKey_key" ON "Troubleshoot"("requestKey");
