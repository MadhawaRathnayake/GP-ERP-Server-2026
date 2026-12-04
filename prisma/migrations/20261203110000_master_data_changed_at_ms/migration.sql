-- hand-written: changedAt (20261203100000) becomes changedAtMs, milliseconds since 1970 from the database's clock.
-- A timestamptz goes through the Prisma pg adapter as wall-clock text read in the session's timezone (Asia/Colombo),
-- so a time the database makes and a time the app sends differ by 5:30 (docs/known-issues.md). A plain number can't
-- shift, so GET /<list>/sync compares like with like. RENAME and TYPE keep the column's position.
ALTER TABLE "Product" RENAME COLUMN "changedAt" TO "changedAtMs";
ALTER TABLE "Customer" RENAME COLUMN "changedAt" TO "changedAtMs";
ALTER TABLE "Supplier" RENAME COLUMN "changedAt" TO "changedAtMs";

ALTER TABLE "Product" ALTER COLUMN "changedAtMs" DROP DEFAULT,
  ALTER COLUMN "changedAtMs" TYPE BIGINT USING (extract(epoch FROM "changedAtMs") * 1000)::bigint,
  ALTER COLUMN "changedAtMs" SET DEFAULT 0;
ALTER TABLE "Customer" ALTER COLUMN "changedAtMs" DROP DEFAULT,
  ALTER COLUMN "changedAtMs" TYPE BIGINT USING (extract(epoch FROM "changedAtMs") * 1000)::bigint,
  ALTER COLUMN "changedAtMs" SET DEFAULT 0;
ALTER TABLE "Supplier" ALTER COLUMN "changedAtMs" DROP DEFAULT,
  ALTER COLUMN "changedAtMs" TYPE BIGINT USING (extract(epoch FROM "changedAtMs") * 1000)::bigint,
  ALTER COLUMN "changedAtMs" SET DEFAULT 0;

ALTER INDEX "Product_changedAt_idx" RENAME TO "Product_changedAtMs_idx";
ALTER INDEX "Customer_changedAt_idx" RENAME TO "Customer_changedAtMs_idx";
ALTER INDEX "Supplier_changedAt_idx" RENAME TO "Supplier_changedAtMs_idx";

-- hand-written: the time of the write itself (clock_timestamp, not the transaction's start), on insert and update.
-- The default 0 only satisfies NOT NULL: this trigger always sets the value.
CREATE OR REPLACE FUNCTION set_changed_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."changedAtMs" := (extract(epoch FROM clock_timestamp()) * 1000)::bigint;
  RETURN NEW;
END;
$$;
