-- hand-written: pg_trgm GIN indexes for the sales and purchase overviews (modules/sales-orders,
-- modules/procurement-orders), which find an order by any part of any of its document numbers (ILIKE '%…%', which a
-- b-tree index can't serve). pg_trgm is already installed (20261114090300_indexes); a search shorter than 3
-- characters can't use these indexes and scans instead.

-- Sales
CREATE INDEX "SalesOrder_orderNumber_trgm_idx" ON "SalesOrder" USING GIN ("orderNumber" gin_trgm_ops);
CREATE INDEX "Quotation_quotationNumber_trgm_idx" ON "Quotation" USING GIN ("quotationNumber" gin_trgm_ops);
CREATE INDEX "Invoice_invoiceNumber_trgm_idx" ON "Invoice" USING GIN ("invoiceNumber" gin_trgm_ops);
CREATE INDEX "Invoice_draftNumber_trgm_idx" ON "Invoice" USING GIN ("draftNumber" gin_trgm_ops);
CREATE INDEX "DeliveryNote_deliveryNoteNumber_trgm_idx" ON "DeliveryNote" USING GIN ("deliveryNoteNumber" gin_trgm_ops);

-- Procurement
CREATE INDEX "InternalRequisition_internalRequisitionNumber_trgm_idx" ON "InternalRequisition" USING GIN ("internalRequisitionNumber" gin_trgm_ops);
CREATE INDEX "PurchaseOrder_purchaseOrderNumber_trgm_idx" ON "PurchaseOrder" USING GIN ("purchaseOrderNumber" gin_trgm_ops);
CREATE INDEX "GoodsReceivedNote_grnNumber_trgm_idx" ON "GoodsReceivedNote" USING GIN ("grnNumber" gin_trgm_ops);
CREATE INDEX "GoodsReceivedNoteDelivery_supplierInvoiceNumber_trgm_idx" ON "GoodsReceivedNoteDelivery" USING GIN ("supplierInvoiceNumber" gin_trgm_ops);
