-- "The item issuer isn't the item verifier" is now a per-warehouse setting (Warehouse.separateVerifierAndIssuer,
-- 20261207100000). A CHECK sees only its own row, so it can't read the warehouse's setting: drop it. The rule is
-- enforced by setItemIssuer (delivery-notes.service.ts), which reads the setting of the warehouse the goods leave from.
-- A database-level guard spanning the two tables (a trigger) belongs to docs/plans/fail-safe-data.md.

ALTER TABLE "DeliveryNote" DROP CONSTRAINT "DeliveryNote_people_check";
