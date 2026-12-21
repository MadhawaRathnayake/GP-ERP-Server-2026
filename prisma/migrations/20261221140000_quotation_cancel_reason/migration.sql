-- AlterTable
ALTER TABLE "Quotation" ADD COLUMN "cancelReason" TEXT,
ADD COLUMN "cancelledAt" TIMESTAMPTZ(3),
ADD COLUMN "cancelledBy" TEXT;

-- CreateIndex
CREATE INDEX "Quotation_cancelledBy_idx" ON "Quotation"("cancelledBy");

-- AddForeignKey
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_cancelledBy_fkey" FOREIGN KEY ("cancelledBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
