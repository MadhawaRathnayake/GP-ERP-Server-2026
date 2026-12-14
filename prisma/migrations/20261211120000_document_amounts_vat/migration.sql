-- docs/plans/document-amounts.md step 2: VAT per line from the company's rate or the product's own rate, and every
-- quotation and invoice recording how its amounts were worked out. Additions only: no row is changed or removed.
-- The defaults are the behaviour before this (flat rate, calculation version 1), which is how every existing quotation
-- and invoice was calculated, so they record it truthfully.

CREATE TYPE "VatMethod" AS ENUM ('flat', 'perProduct');

ALTER TABLE "Setting" ADD COLUMN "vatMethod" "VatMethod" NOT NULL DEFAULT 'flat';

-- null = the company's rate; 0 = exempt.
ALTER TABLE "Product" ADD COLUMN "vatRate" DECIMAL(5,2);
-- hand-written: a product's own rate is a percentage.
ALTER TABLE "Product" ADD CONSTRAINT "Product_vatRate_check" CHECK ("vatRate" IS NULL OR ("vatRate" >= 0 AND "vatRate" <= 100));

ALTER TABLE "Quotation"
  ADD COLUMN "vatMethod" "VatMethod" NOT NULL DEFAULT 'flat',
  ADD COLUMN "calculationVersion" INTEGER NOT NULL DEFAULT 1;
-- hand-written: only the versions in docs/decisions/document-amounts.md.
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_calculationVersion_check" CHECK ("calculationVersion" IN (1, 2));

ALTER TABLE "Invoice"
  ADD COLUMN "vatMethod" "VatMethod" NOT NULL DEFAULT 'flat',
  ADD COLUMN "calculationVersion" INTEGER NOT NULL DEFAULT 1;
-- hand-written: as on Quotation.
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_calculationVersion_check" CHECK ("calculationVersion" IN (1, 2));
