-- hand-written: procurement lifecycles (docs/decisions/document-lifecycles.md, docs/plans/document-lifecycles.md S1).
-- Deletes no row. Each status column goes to text, its rows are mapped (comments below), then it becomes the new enum:
-- a new enum value can't be used in the transaction that adds it, and an ALTER … USING can't run a subquery.

-- ─── Internal requisitions ───────────────────────────────────────────────────

ALTER TABLE "InternalRequisition" DROP CONSTRAINT "InternalRequisition_cancel_check";
ALTER TABLE "InternalRequisition" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "InternalRequisition" ALTER COLUMN "status" TYPE TEXT;
DROP TYPE "InternalRequisitionStatus";
CREATE TYPE "InternalRequisitionStatus" AS ENUM (
  'pending', 'approved', 'rejected', 'poCreated', 'grnCreated', 'cancelled', 'cancelledAfterApproved', 'cancelledAfterFinalized'
);

-- An approved local IR that has its purchase order: the PO was its last step → poCreated.
UPDATE "InternalRequisition" AS ir SET "status" = 'poCreated'
WHERE ir."status" = 'approved' AND NOT ir."isInternational"
  AND EXISTS (SELECT 1 FROM "PurchaseOrder" AS po WHERE po."internalRequisitionId" = ir."id" AND NOT po."isDeleted");

-- An approved international IR that has its GRN → grnCreated.
UPDATE "InternalRequisition" AS ir SET "status" = 'grnCreated'
WHERE ir."status" = 'approved' AND ir."isInternational"
  AND EXISTS (SELECT 1 FROM "GoodsReceivedNote" AS grn WHERE grn."internalRequisitionId" = ir."id" AND NOT grn."isDeleted");

-- Every other IR keeps its status (pending, approved, rejected, cancelled, cancelledAfterApproved). IRs cancelled with
-- their PO by the old cascade stay cancelledAfterApproved: that is what happened to them.
ALTER TABLE "InternalRequisition" ALTER COLUMN "status" TYPE "InternalRequisitionStatus" USING "status"::"InternalRequisitionStatus";
ALTER TABLE "InternalRequisition" ALTER COLUMN "status" SET DEFAULT 'pending';
ALTER TABLE "InternalRequisition" ADD CONSTRAINT "InternalRequisition_cancel_check" CHECK (
  CASE WHEN "status" IN ('cancelled', 'cancelledAfterApproved', 'cancelledAfterFinalized')
    THEN "cancelReason" IS NOT NULL AND "cancelledAt" IS NOT NULL
    ELSE "cancelReason" IS NULL AND "cancelledBy" IS NULL AND "cancelledAt" IS NULL
  END
);

-- ─── Purchase orders ─────────────────────────────────────────────────────────

ALTER TABLE "PurchaseOrder" DROP CONSTRAINT "PurchaseOrder_cancel_check";
ALTER TABLE "PurchaseOrder" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "PurchaseOrder" ALTER COLUMN "status" TYPE TEXT;
DROP TYPE "PurchaseOrderStatus";
CREATE TYPE "PurchaseOrderStatus" AS ENUM (
  'pending', 'approved', 'rejected', 'grnCreated', 'cancelled', 'cancelledAfterApproved', 'cancelledAfterFinalized'
);

-- completed (set by its GRN when everything arrived) → grnCreated: the PO's last step was making its GRN.
UPDATE "PurchaseOrder" SET "status" = 'grnCreated' WHERE "status" = 'completed';

-- An approved PO whose IR has a GRN (goods still to come) → grnCreated.
UPDATE "PurchaseOrder" AS po SET "status" = 'grnCreated'
WHERE po."status" = 'approved'
  AND EXISTS (SELECT 1 FROM "GoodsReceivedNote" AS grn WHERE grn."internalRequisitionId" = po."internalRequisitionId" AND NOT grn."isDeleted");

-- Every other PO keeps its status (pending, approved, rejected, cancelled, cancelledAfterApproved).
ALTER TABLE "PurchaseOrder" ALTER COLUMN "status" TYPE "PurchaseOrderStatus" USING "status"::"PurchaseOrderStatus";
ALTER TABLE "PurchaseOrder" ALTER COLUMN "status" SET DEFAULT 'pending';
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_cancel_check" CHECK (
  CASE WHEN "status" IN ('cancelled', 'cancelledAfterApproved', 'cancelledAfterFinalized')
    THEN "cancelReason" IS NOT NULL AND "cancelledAt" IS NOT NULL
    ELSE "cancelReason" IS NULL AND "cancelledBy" IS NULL AND "cancelledAt" IS NULL
  END
);

-- ─── Goods received notes ────────────────────────────────────────────────────

-- New columns at the end of tables with data (after the audit columns, like Role.isSystem).
ALTER TABLE "GoodsReceivedNote" ADD COLUMN "incompleteReason" TEXT;
ALTER TABLE "GoodsReceivedNote" ADD COLUMN "cancelReason" TEXT;
ALTER TABLE "GoodsReceivedNote" ADD COLUMN "cancelledBy" TEXT;
ALTER TABLE "GoodsReceivedNote" ADD COLUMN "cancelledAt" TIMESTAMPTZ(3);
ALTER TABLE "GoodsReceivedNote" ADD CONSTRAINT "GoodsReceivedNote_cancelledBy_fkey"
  FOREIGN KEY ("cancelledBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "GoodsReceivedNoteItem" ADD COLUMN "excessReason" TEXT;
ALTER TABLE "GoodsReceivedNoteDelivery" ADD COLUMN "stockedAt" TIMESTAMPTZ(3);

-- Every existing delivery put its goods in stock when it was saved → stockedAt = its createdAt.
UPDATE "GoodsReceivedNoteDelivery" SET "stockedAt" = "createdAt";

-- Any quantity may arrive now (short and excess are shown, an excess needs a reason): the cap on received goes.
ALTER TABLE "GoodsReceivedNoteItem" DROP CONSTRAINT "GoodsReceivedNoteItem_quantity_check";
ALTER TABLE "GoodsReceivedNoteItem" ADD CONSTRAINT "GoodsReceivedNoteItem_quantity_check"
  CHECK ("orderedQuantity" >= 1 AND "receivedQuantity" >= 0);

ALTER TABLE "GoodsReceivedNote" ALTER COLUMN "status" TYPE TEXT;
DROP TYPE "GoodsReceivedNoteStatus";
CREATE TYPE "GoodsReceivedNoteStatus" AS ENUM ('draft', 'partiallyCompleted', 'completed', 'completedIncomplete', 'cancelled');

-- Every existing GRN has its deliveries in stock. By its quantities: a line still short → partiallyCompleted (it stays
-- open for more deliveries); everything arrived → completed (finalizedWithoutSerials included: missing serials are a
-- derived flag now, not a status).
UPDATE "GoodsReceivedNote" AS grn SET "status" = CASE
  WHEN EXISTS (
    SELECT 1 FROM "GoodsReceivedNoteItem" AS item
    WHERE item."goodsReceivedNoteId" = grn."id" AND NOT item."isDeleted" AND item."receivedQuantity" < item."orderedQuantity"
  ) THEN 'partiallyCompleted'
  ELSE 'completed'
END;

ALTER TABLE "GoodsReceivedNote" ALTER COLUMN "status" TYPE "GoodsReceivedNoteStatus" USING "status"::"GoodsReceivedNoteStatus";

-- A cancelled GRN says who cancelled it, when and why; any other has none of the three.
ALTER TABLE "GoodsReceivedNote" ADD CONSTRAINT "GoodsReceivedNote_cancel_check" CHECK (
  CASE WHEN "status" = 'cancelled'
    THEN "cancelReason" IS NOT NULL AND "cancelledAt" IS NOT NULL
    ELSE "cancelReason" IS NULL AND "cancelledBy" IS NULL AND "cancelledAt" IS NULL
  END
);

-- A GRN completed with goods short has its reason; any other has none.
ALTER TABLE "GoodsReceivedNote" ADD CONSTRAINT "GoodsReceivedNote_incomplete_check" CHECK (
  ("status" = 'completedIncomplete') = ("incompleteReason" IS NOT NULL)
);
