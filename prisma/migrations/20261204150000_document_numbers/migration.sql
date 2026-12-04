-- The new document numbers (docs/plans/warehouses.md §4, step 3b): one format for every document type, TT YY MON BB
-- NNNNNN, e.g. IN26DEC01000001, with one counter per type, branch and month. Existing documents keep their numbers
-- (GPQ-0000001, 26NOV_GP01_14, GPDN-1, …); the old and new shapes can't clash, so the unique indexes stay.

-- hand-written: the next number of a document type (QT, SO, IN, DN, IR, PO, GR) for a day (today in the company
-- timezone) and a branch (the document's), e.g. IN26DEC01000001. A draft counts on its own sequence (IN.draft) and ends
-- in -draft. The counter comes from next_sequence_value() (20261109120000_number_sequence): taken in the transaction
-- that saves the document, so a rollback gives it back and there are no gaps. Past 999,999 in a month the counter
-- simply grows a digit. No row when the branch doesn't exist (the service reports it).
CREATE FUNCTION next_document_number(doc_type text, day date, branch_id integer, is_draft boolean) RETURNS text LANGUAGE sql AS $$
  SELECT doc_type || to_char(day, 'YYMON') || b."code" || lpad(n::text, greatest(6, length(n::text)), '0')
    || CASE WHEN is_draft THEN '-draft' ELSE '' END
  FROM "Branch" b,
    LATERAL next_sequence_value(doc_type || CASE WHEN is_draft THEN '.draft' ELSE '' END, to_char(day, 'YYMON'), b."code") AS n
  WHERE b."id" = branch_id
$$;

-- hand-written: every new number is given by the service (modules/numbers), so the old defaults go, and with them the
-- functions that made the old numbers. Their sequences stay while the old-data imports aren't finished (the import
-- scripts set them); no new number uses them.
ALTER TABLE "SalesOrder" ALTER COLUMN "orderNumber" DROP DEFAULT;
ALTER TABLE "Quotation" ALTER COLUMN "quotationNumber" DROP DEFAULT;
ALTER TABLE "DeliveryNote" ALTER COLUMN "deliveryNoteNumber" DROP DEFAULT;
ALTER TABLE "InternalRequisition" ALTER COLUMN "internalRequisitionNumber" DROP DEFAULT;
ALTER TABLE "PurchaseOrder" ALTER COLUMN "purchaseOrderNumber" DROP DEFAULT;
ALTER TABLE "GoodsReceivedNote" ALTER COLUMN "grnNumber" DROP DEFAULT;

DROP FUNCTION next_sales_order_number();
DROP FUNCTION next_quotation_number();
DROP FUNCTION next_invoice_number(text, date, text);
DROP FUNCTION next_delivery_note_number();
DROP FUNCTION next_internal_requisition_number();
DROP FUNCTION next_purchase_order_number();
DROP FUNCTION next_grn_number();

-- The branch code in numbers is now the user's branch (Branch.code), not their role's.
ALTER TABLE "Role" DROP COLUMN "branchCode";
