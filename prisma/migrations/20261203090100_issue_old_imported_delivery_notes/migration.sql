-- hand-written: data only. 1,556 delivery notes imported from the old system as drafts (2022 to 2026) were delivered
-- long ago: their invoices are finalized, and the other imported notes are issued. They become issued, like those, with
-- the note's own date as the issue date. Item verifier: System Bot (system@gundapower.com); item issuer: Administrator
-- (gpadminit@gundapower.com). A note that already has a verifier keeps it, and gets the one of the two that differs
-- from it as issuer (DeliveryNote_people_check: verifier and issuer are different users). Only imported drafts made
-- before 2026-09-03 (3 months before this migration was written), so a recent one is left for a person.
DO $$
DECLARE
  bot TEXT;
  admin TEXT;
  changed INTEGER;
BEGIN
  SELECT id INTO bot FROM "User" WHERE email = 'system@gundapower.com';
  SELECT id INTO admin FROM "User" WHERE email = 'gpadminit@gundapower.com';
  IF bot IS NULL OR admin IS NULL THEN
    RAISE EXCEPTION 'system@gundapower.com and gpadminit@gundapower.com must exist before this migration';
  END IF;

  UPDATE "DeliveryNote" AS note
  SET "status" = 'issued',
      "itemVerifierId" = COALESCE(note."itemVerifierId", bot),
      "itemIssuerId" = CASE WHEN COALESCE(note."itemVerifierId", bot) = bot THEN admin ELSE bot END,
      "issuedAt" = note."createdAt",
      "modifiedBy" = bot,
      "modifiedAt" = now()
  FROM "Invoice" AS invoice
  WHERE invoice."id" = note."invoiceId"
    AND invoice."status" = 'finalized'
    AND note."isImported"
    AND note."status" = 'draft'
    AND NOT note."isDeleted"
    AND note."createdAt" < '2026-09-03T00:00:00Z';
  GET DIAGNOSTICS changed = ROW_COUNT;
  RAISE NOTICE 'issued % old imported delivery notes', changed;
END $$;
