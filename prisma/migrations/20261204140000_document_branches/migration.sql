-- Branch on every document (docs/plans/warehouses.md, step 3a): quotations, sales orders, invoices, delivery notes,
-- internal requisitions, purchase orders and GRNs get the branch of the user who made them. Every existing document
-- was made at the Main Branch (01).

-- hand-written: each column is added with branch 01 as its default, then the default is dropped, so new rows must name
-- their branch. A constant default is stored once in the catalogue (PostgreSQL 11+): the tables, Invoice the largest,
-- are not rewritten, and no UPDATE fires their live-event triggers. A column can't default to a subquery, hence the
-- dynamic SQL. Like User.branchId, the columns land after the audit columns in the database (these tables have data and
-- are referenced by others, so they aren't recreated); schema.prisma lists them with the other fields.
DO $$
DECLARE
  main_branch INTEGER := (SELECT "id" FROM "Branch" WHERE "code" = '01');
  doc TEXT;
BEGIN
  IF main_branch IS NULL THEN
    RAISE EXCEPTION 'Branch 01 (Main Branch) is missing; apply 20261204130000_branches first';
  END IF;
  FOREACH doc IN ARRAY ARRAY['SalesOrder', 'Quotation', 'Invoice', 'DeliveryNote', 'InternalRequisition', 'PurchaseOrder', 'GoodsReceivedNote'] LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN "branchId" INTEGER NOT NULL DEFAULT %s', doc, main_branch);
    EXECUTE format('ALTER TABLE %I ALTER COLUMN "branchId" DROP DEFAULT', doc);
  END LOOP;
END $$;

-- CreateIndex
CREATE INDEX "SalesOrder_branchId_idx" ON "SalesOrder"("branchId");

-- CreateIndex
CREATE INDEX "Quotation_branchId_idx" ON "Quotation"("branchId");

-- CreateIndex
CREATE INDEX "Invoice_branchId_idx" ON "Invoice"("branchId");

-- CreateIndex
CREATE INDEX "DeliveryNote_branchId_idx" ON "DeliveryNote"("branchId");

-- CreateIndex
CREATE INDEX "InternalRequisition_branchId_idx" ON "InternalRequisition"("branchId");

-- CreateIndex
CREATE INDEX "PurchaseOrder_branchId_idx" ON "PurchaseOrder"("branchId");

-- CreateIndex
CREATE INDEX "GoodsReceivedNote_branchId_idx" ON "GoodsReceivedNote"("branchId");

-- AddForeignKey
ALTER TABLE "SalesOrder" ADD CONSTRAINT "SalesOrder_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryNote" ADD CONSTRAINT "DeliveryNote_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InternalRequisition" ADD CONSTRAINT "InternalRequisition_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoodsReceivedNote" ADD CONSTRAINT "GoodsReceivedNote_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
