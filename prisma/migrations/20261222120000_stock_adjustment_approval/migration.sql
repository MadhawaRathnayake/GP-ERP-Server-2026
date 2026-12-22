-- Stock adjustments by hand go through approval (Admin -> Approvals, screen STOCK_ADJUSTMENTS). Only adds a table and
-- an enum: no existing row changes. Adjustments made before this have no StockAdjustment row; their stock movements stay.
-- CreateEnum
CREATE TYPE "StockAdjustmentStatus" AS ENUM ('pending', 'approved', 'rejected', 'cancelled');

-- CreateTable
CREATE TABLE "StockAdjustment" (
    "id" SERIAL NOT NULL,
    "status" "StockAdjustmentStatus" NOT NULL,
    "productId" TEXT NOT NULL,
    "warehouseId" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "change" JSONB NOT NULL,
    "createdBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "modifiedBy" TEXT,
    "modifiedAt" TIMESTAMPTZ(3),
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "StockAdjustment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StockAdjustment_status_id_idx" ON "StockAdjustment"("status", "id");

-- CreateIndex
CREATE INDEX "StockAdjustment_productId_id_idx" ON "StockAdjustment"("productId", "id");

-- CreateIndex
CREATE INDEX "StockAdjustment_warehouseId_idx" ON "StockAdjustment"("warehouseId");

-- AddForeignKey
ALTER TABLE "StockAdjustment" ADD CONSTRAINT "StockAdjustment_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockAdjustment" ADD CONSTRAINT "StockAdjustment_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockAdjustment" ADD CONSTRAINT "StockAdjustment_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockAdjustment" ADD CONSTRAINT "StockAdjustment_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Cache invalidation: notify platform/cache/db-events.plugin.ts on any write to "StockAdjustment"
CREATE TRIGGER "StockAdjustment_notify_change"
AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "StockAdjustment"
FOR EACH STATEMENT EXECUTE FUNCTION notify_change();
