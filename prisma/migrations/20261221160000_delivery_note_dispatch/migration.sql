-- hand-written: a delivery note's dispatch date and delivery method, and Confirm Delivered (status delivered, with
-- when and by whom), as in the old system. Only adds: no row changes (every existing note satisfies the checks).

ALTER TYPE "DeliveryNoteStatus" ADD VALUE IF NOT EXISTS 'delivered' AFTER 'issued';

ALTER TABLE "DeliveryNote"
  ADD COLUMN "dispatchDate" DATE,
  ADD COLUMN "deliveryMethod" TEXT,
  ADD COLUMN "deliveredAt" TIMESTAMPTZ(3),
  ADD COLUMN "deliveredById" TEXT;

ALTER TABLE "DeliveryNote" ADD CONSTRAINT "DeliveryNote_deliveredById_fkey" FOREIGN KEY ("deliveredById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The checks compare "status" as text: a new enum value can't be used in the transaction that adds it.
-- A delivered note was issued first, so it keeps the issued note's rule; a draft has no issuer yet.
ALTER TABLE "DeliveryNote" DROP CONSTRAINT "DeliveryNote_issued_check";
ALTER TABLE "DeliveryNote" ADD CONSTRAINT "DeliveryNote_issued_check" CHECK (
  ("status"::text NOT IN ('issued', 'delivered') OR "isImported" OR ("itemVerifierId" IS NOT NULL AND "itemIssuerId" IS NOT NULL AND "issuedAt" IS NOT NULL))
  AND ("status"::text <> 'draft' OR "itemIssuerId" IS NULL)
);

-- A delivered note says when and by whom.
ALTER TABLE "DeliveryNote" ADD CONSTRAINT "DeliveryNote_delivered_check" CHECK (
  "status"::text <> 'delivered' OR ("deliveredAt" IS NOT NULL AND "deliveredById" IS NOT NULL)
);
