-- hand-written: minimum stock is removed from products and IR lines (docs/plans/warehouses.md, step 1, decision 12).
-- The IR line's CHECK covers both "quantity" and "minimumStock"; dropping the column would drop the whole CHECK, and
-- with it "quantity" >= 1. So the CHECK is replaced by one on the quantity alone first.
ALTER TABLE "InternalRequisitionItem" DROP CONSTRAINT "InternalRequisitionItem_quantity_check";
ALTER TABLE "InternalRequisitionItem" ADD CONSTRAINT "InternalRequisitionItem_quantity_check" CHECK ("quantity" >= 1);

ALTER TABLE "InternalRequisitionItem" DROP COLUMN "minimumStock";

ALTER TABLE "Product" DROP COLUMN "minimumStock";
