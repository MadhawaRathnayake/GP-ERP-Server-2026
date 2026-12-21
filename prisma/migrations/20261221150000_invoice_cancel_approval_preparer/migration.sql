-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN "cancelReason" TEXT,
ADD COLUMN "cancelRequestedAt" TIMESTAMPTZ(3),
ADD COLUMN "cancelRequestedBy" TEXT,
ADD COLUMN "itemPreparerId" TEXT;

-- CreateIndex
CREATE INDEX "Invoice_cancelRequestedBy_idx" ON "Invoice"("cancelRequestedBy");

-- CreateIndex
CREATE INDEX "Invoice_cancelRequestedAt_idx" ON "Invoice"("cancelRequestedAt");

-- CreateIndex
CREATE INDEX "Invoice_itemPreparerId_idx" ON "Invoice"("itemPreparerId");

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_cancelRequestedBy_fkey" FOREIGN KEY ("cancelRequestedBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_itemPreparerId_fkey" FOREIGN KEY ("itemPreparerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written: a cancel request has who asked, when and why, all together.
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_cancel_request_check" CHECK (
  ("cancelRequestedBy" IS NULL) = ("cancelRequestedAt" IS NULL)
  AND ("cancelRequestedAt" IS NULL OR "cancelReason" IS NOT NULL)
);
