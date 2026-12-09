-- After-sales plan step 11 (D7): a quotation is for a sale only. Repairs and warranty claims have their own documents,
-- so the quotation's type, service charge and the references to an item sold before go. The owner approved dropping
-- them (2026-12-09): the only values lost are those of imported old-system test quotations.
ALTER TABLE "Quotation" DROP CONSTRAINT "Quotation_type_fields_check";
ALTER TABLE "Quotation" DROP CONSTRAINT "Quotation_service_charge_check";
ALTER TABLE "Quotation" DROP CONSTRAINT "Quotation_pre_order_check";

ALTER TABLE "Quotation" DROP CONSTRAINT "Quotation_oldInvoiceId_fkey";
ALTER TABLE "Quotation" DROP CONSTRAINT "Quotation_oldSerialItemId_fkey";
DROP INDEX "Quotation_oldInvoiceId_idx";
DROP INDEX "Quotation_oldSerialItemId_idx";

ALTER TABLE "Quotation"
  DROP COLUMN "type",
  DROP COLUMN "repairReceiveNoteId",
  DROP COLUMN "troubleshootId",
  DROP COLUMN "oldInvoiceId",
  DROP COLUMN "oldInvoiceNumber",
  DROP COLUMN "oldSerialItemId",
  DROP COLUMN "oldSerialNumber",
  DROP COLUMN "productModel",
  DROP COLUMN "serviceCharge",
  DROP COLUMN "serviceTaxRate";

-- An invoice other than a sale is a repair's or a warranty claim's (their own modules), or one imported from the old
-- system. Nothing else may make one.
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_sales_only_check" CHECK (
  "type" = 'sales' OR "repairId" IS NOT NULL OR "warrantyClaimId" IS NOT NULL OR "isImported"
);
