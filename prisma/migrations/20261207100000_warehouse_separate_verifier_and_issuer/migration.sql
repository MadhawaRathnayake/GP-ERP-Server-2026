-- A per-warehouse setting (Admin → Warehouses): a delivery note issued from the warehouse needs an item issuer who
-- isn't its item verifier. true for every warehouse, which keeps the rule as it was (one rule for all) until an admin
-- turns it off for a small warehouse one person runs. Checked when a note is issued (delivery-notes.service.ts).

-- AlterTable
ALTER TABLE "Warehouse" ADD COLUMN     "separateVerifierAndIssuer" BOOLEAN NOT NULL DEFAULT true;
