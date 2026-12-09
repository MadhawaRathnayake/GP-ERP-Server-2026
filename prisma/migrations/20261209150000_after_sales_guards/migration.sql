-- hand-written: the after-sales guards (docs/plans/after-sales.md step 12). Two parts, neither removes or changes a row.

-- 1. D28: the replacement email is optional, so a claim can be invoiced and issued without one. Only emailSent (sent
-- while it waited for its invoice) still needs a sent email. The constraint is replaced; no row changes.
ALTER TABLE "Troubleshoot" DROP CONSTRAINT "Troubleshoot_email_check";
ALTER TABLE "Troubleshoot" ADD CONSTRAINT "Troubleshoot_email_check" CHECK (
  ("emailSentAt" IS NULL OR ("emailTo" IS NOT NULL AND "emailSubject" IS NOT NULL AND "emailBody" IS NOT NULL))
  AND ("status" <> 'emailSent' OR "emailSentAt" IS NOT NULL)
);

-- 2. D27: the guards are permission keys. Each new key is granted to every role that has the related key today, so
-- nobody loses an action until an admin unticks it in the role editor (that switches the guard on).
-- TROUBLESHOOTS.RESEND_EMAIL is granted to nobody: Super Admin has every key anyway. Insert only.

-- The permissions-sync plugin creates these at boot, after migrations run, so they're created here to grant them now.
-- Descriptions are refreshed from code at boot.
INSERT INTO "Permission" ("screenCode", "permissionCode", "description")
VALUES
  ('REPAIRS', 'NO_CHARGE', 'Save a non-GP repair''s service charge as 0 (no charge)'),
  ('REPAIR_INVOICES', 'CHANGE_PRICES', 'Change a repair invoice''s part prices or service charge'),
  ('WARRANTY_INVOICES', 'CHANGE_FEE', 'Change or remove a warranty invoice''s fee, or whether VAT is added to it'),
  ('REPAIR_RECEIVED_NOTES', 'CANCEL_COMPLETED', 'Also cancel a repair job whose repair is completed'),
  ('WARRANTY_INVOICES', 'REVERSE_ISSUE', 'Reverse the issue of a replacement'),
  ('TROUBLESHOOTS', 'RESEND_EMAIL', 'Send a troubleshoot''s replacement email again')
ON CONFLICT ("screenCode", "permissionCode") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT DISTINCT held."roleId", guard."id"
FROM "RolePermission" AS held
JOIN "Permission" AS related ON related."id" = held."permissionId"
JOIN (
  VALUES
    ('REPAIRS', 'CREATE', 'NO_CHARGE'),
    ('REPAIRS', 'EDIT', 'NO_CHARGE'),
    ('REPAIR_INVOICES', 'CREATE', 'CHANGE_PRICES'),
    ('REPAIR_INVOICES', 'EDIT', 'CHANGE_PRICES'),
    ('WARRANTY_INVOICES', 'CREATE', 'CHANGE_FEE'),
    ('WARRANTY_INVOICES', 'EDIT', 'CHANGE_FEE'),
    ('REPAIR_RECEIVED_NOTES', 'CANCEL', 'CANCEL_COMPLETED'),
    ('WARRANTY_INVOICES', 'CANCEL', 'REVERSE_ISSUE')
) AS grants ("screenCode", "relatedCode", "guardCode")
  ON grants."screenCode" = related."screenCode" AND grants."relatedCode" = related."permissionCode"
JOIN "Permission" AS guard ON guard."screenCode" = grants."screenCode" AND guard."permissionCode" = grants."guardCode"
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
