-- hand-written: Product.changedAt, Customer.changedAt and Supplier.changedAt: when the row last changed, whoever wrote
-- it (the app, a stock movement, a migration, psql). GET /<list>/sync?since= sends the rows changed since a client's
-- last sync (src/platform/http/pagination.ts). modifiedAt can't do this: it's set by the app for a person's edits only.
-- The tables hold data, so the columns are added rather than the tables recreated: in the database they sit after the
-- audit columns, like Product.stockVersion. Nothing reads columns by position.
ALTER TABLE "Product" ADD COLUMN "changedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "Customer" ADD COLUMN "changedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "Supplier" ADD COLUMN "changedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE INDEX "Product_changedAt_idx" ON "Product"("changedAt");
CREATE INDEX "Customer_changedAt_idx" ON "Customer"("changedAt");
CREATE INDEX "Supplier_changedAt_idx" ON "Supplier"("changedAt");

-- hand-written: stamps the time of the write itself (clock_timestamp, not the transaction's start), so a long
-- transaction's rows aren't dated earlier than needed. BEFORE, so the value is in what UPDATE … RETURNING sends back.
CREATE FUNCTION set_changed_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."changedAt" := clock_timestamp();
  RETURN NEW;
END;
$$;

CREATE TRIGGER "Product_set_changed_at" BEFORE INSERT OR UPDATE ON "Product" FOR EACH ROW EXECUTE FUNCTION set_changed_at();
CREATE TRIGGER "Customer_set_changed_at" BEFORE INSERT OR UPDATE ON "Customer" FOR EACH ROW EXECUTE FUNCTION set_changed_at();
CREATE TRIGGER "Supplier_set_changed_at" BEFORE INSERT OR UPDATE ON "Supplier" FOR EACH ROW EXECUTE FUNCTION set_changed_at();
