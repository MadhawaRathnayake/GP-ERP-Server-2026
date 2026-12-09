-- hand-written: revenue guards (docs/plans/after-sales.md D10). A month's revenue never changes once it is over: an
-- invoice counts in the month it was finalized and, if cancelled later, as a minus in the month it was cancelled, both
-- from its own stored amounts. These make the database refuse anything that would move those figures. Adds a CHECK and
-- triggers only; no row is changed or removed.

-- 1. A cancelled-after-finalizing invoice has both days, cancelled no earlier than finalized; a finalized one has its day.
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_revenue_dates_check" CHECK (
  ("status" <> 'finalized' OR "finalizedAt" IS NOT NULL)
  AND ("status" <> 'cancelledAfterFinalized'
    OR ("finalizedAt" IS NOT NULL AND "cancelledAt" IS NOT NULL AND "cancelledAt" >= "finalizedAt"))
);

-- 2. Once finalized, what revenue reads from an invoice never changes, it is never marked deleted, and its only next
-- status is cancelledAfterFinalized (whose day, once set, stays).
CREATE FUNCTION invoice_revenue_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" NOT IN ('finalized', 'cancelledAfterFinalized') THEN
    RETURN NEW;
  END IF;
  IF NEW."subtotal" IS DISTINCT FROM OLD."subtotal" OR NEW."discountTotal" IS DISTINCT FROM OLD."discountTotal"
    OR NEW."taxTotal" IS DISTINCT FROM OLD."taxTotal" OR NEW."grandTotal" IS DISTINCT FROM OLD."grandTotal"
    OR NEW."serviceCharge" IS DISTINCT FROM OLD."serviceCharge" OR NEW."serviceTaxRate" IS DISTINCT FROM OLD."serviceTaxRate"
    OR NEW."type" IS DISTINCT FROM OLD."type" OR NEW."branchId" IS DISTINCT FROM OLD."branchId"
    OR NEW."finalizedAt" IS DISTINCT FROM OLD."finalizedAt" OR NEW."isDeleted" IS DISTINCT FROM OLD."isDeleted" THEN
    RAISE EXCEPTION 'Invoice % is finalized: its amounts, type, branch, invoice date and deleted flag can''t change', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'Invoice_revenue_guard';
  END IF;
  IF NEW."status" IS DISTINCT FROM OLD."status"
    AND NOT (OLD."status" = 'finalized' AND NEW."status" = 'cancelledAfterFinalized') THEN
    RAISE EXCEPTION 'Invoice % is %: it can''t become %', OLD."id", OLD."status", NEW."status"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'Invoice_revenue_guard';
  END IF;
  IF OLD."status" = 'cancelledAfterFinalized' AND NEW."cancelledAt" IS DISTINCT FROM OLD."cancelledAt" THEN
    RAISE EXCEPTION 'Invoice % is cancelled: its cancellation day can''t change', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'Invoice_revenue_guard';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "Invoice_revenue_guard" BEFORE UPDATE ON "Invoice"
  FOR EACH ROW EXECUTE FUNCTION invoice_revenue_guard();

-- 3. A finalized invoice's lines keep their amounts and stay on it. Other columns (a line's warranty end) may change.
CREATE FUNCTION invoice_item_revenue_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."subtotal" IS DISTINCT FROM OLD."subtotal" OR NEW."discountAmount" IS DISTINCT FROM OLD."discountAmount"
    OR NEW."taxAmount" IS DISTINCT FROM OLD."taxAmount" OR NEW."lineTotal" IS DISTINCT FROM OLD."lineTotal"
    OR NEW."isDeleted" IS DISTINCT FROM OLD."isDeleted" OR NEW."invoiceId" IS DISTINCT FROM OLD."invoiceId" THEN
    IF EXISTS (SELECT 1 FROM "Invoice" WHERE "id" = OLD."invoiceId" AND "status" IN ('finalized', 'cancelledAfterFinalized')) THEN
      RAISE EXCEPTION 'Invoice % is finalized: its lines'' amounts can''t change', OLD."invoiceId"
        USING ERRCODE = 'check_violation', CONSTRAINT = 'InvoiceItem_revenue_guard';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "InvoiceItem_revenue_guard" BEFORE UPDATE ON "InvoiceItem"
  FOR EACH ROW EXECUTE FUNCTION invoice_item_revenue_guard();
