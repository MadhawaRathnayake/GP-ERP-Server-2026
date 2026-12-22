-- hand-written: sales lifecycles (docs/decisions/document-lifecycles.md), part 2. Deletes nothing: one status mapping,
-- new nullable columns, and indexes and checks recreated for the new statuses.

-- Delivery notes: a draft note can be cancelled (with who, when and why), and its invoice may then get a new one, so
-- an invoice can have several notes, at most one of them not cancelled. Existing notes get NULL cancel details
-- (the ones cancelled with their invoice before this kept no reason).
ALTER TABLE "DeliveryNote"
  ADD COLUMN "cancelReason" TEXT,
  ADD COLUMN "cancelledBy" TEXT,
  ADD COLUMN "cancelledAt" TIMESTAMPTZ(3);

ALTER TABLE "DeliveryNote" ADD CONSTRAINT "DeliveryNote_cancelledBy_fkey" FOREIGN KEY ("cancelledBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

DROP INDEX "DeliveryNote_invoiceId_key";
CREATE INDEX "DeliveryNote_invoiceId_idx" ON "DeliveryNote"("invoiceId");
-- Every invoice has at most one note today, so this always builds.
CREATE UNIQUE INDEX "DeliveryNote_invoiceId_live_key" ON "DeliveryNote"("invoiceId") WHERE "status" <> 'cancelled';

-- Invoices: a sales draft that already has its item preparer and a scanned unit for every unit of its serial-tracked
-- lines becomes prepared. Every other draft stays a draft (the user adds the preparer again to prepare it). Cancelled
-- invoices keep their status: whether a cancelled draft was prepared can't be told any more.
UPDATE "Invoice" AS i
SET "status" = 'prepared'
WHERE i."status" = 'draft'
  AND i."type" = 'sales'
  AND i."repairId" IS NULL
  AND i."warrantyClaimId" IS NULL
  AND i."itemPreparerId" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM "InvoiceItem" AS line
    WHERE line."invoiceId" = i."id" AND NOT line."isDeleted" AND line."trackingType" = 'serial'
      AND line."quantity" > (
        SELECT count(*) FROM "InvoiceSerialItem" AS pick
        WHERE pick."invoiceId" = i."id" AND pick."productId" = line."productId" AND pick."releasedAt" IS NULL AND NOT pick."isDeleted"
      )
  );

-- A cancelled-after-prepared invoice counts as cancelled, and a prepared one has no final number yet, like a draft.
DROP INDEX "Invoice_quotationId_live_key";
CREATE UNIQUE INDEX "Invoice_quotationId_live_key" ON "Invoice"("quotationId")
  WHERE "status" NOT IN ('cancelled', 'cancelledAfterPrepared', 'cancelledAfterFinalized');

DROP INDEX "Invoice_salesOrderId_live_key";
CREATE UNIQUE INDEX "Invoice_salesOrderId_live_key" ON "Invoice"("salesOrderId")
  WHERE "status" NOT IN ('cancelled', 'cancelledAfterPrepared', 'cancelledAfterFinalized');

ALTER TABLE "Invoice" DROP CONSTRAINT "Invoice_number_check";
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_number_check" CHECK (
  ("status" NOT IN ('draft', 'prepared', 'cancelled', 'cancelledAfterPrepared') OR "invoiceNumber" IS NULL)
  AND ("status" NOT IN ('finalized', 'cancelledAfterFinalized') OR "invoiceNumber" IS NOT NULL)
);
