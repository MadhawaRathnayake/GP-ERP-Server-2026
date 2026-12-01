-- hand-written: sales orders. A SalesOrder is the identity of one sale from its first document to its last: a
-- quotation and the invoices made from it, or a direct invoice. It holds only its number; statuses, dates, people and
-- totals stay on the documents, and the overview (modules/sales-orders) works the order's stage out from them.
--
-- Order numbers are "GPSO-" + at least 7 digits (GPSO-0000001), from next_sales_order_number() like
-- next_quotation_number(). Existing orders are numbered in the order their first document was made.
CREATE SEQUENCE sales_order_number_seq;

CREATE FUNCTION next_sales_order_number() RETURNS text LANGUAGE sql AS $$
  SELECT 'GPSO-' || lpad(n::text, greatest(7, length(n::text)), '0') FROM nextval('sales_order_number_seq') AS n
$$;

-- CreateTable
CREATE TABLE "SalesOrder" (
    "id" SERIAL NOT NULL,
    "orderNumber" TEXT NOT NULL DEFAULT next_sales_order_number(),
    "createdBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "modifiedBy" TEXT,
    "modifiedAt" TIMESTAMPTZ(3),
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "SalesOrder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SalesOrder_orderNumber_key" ON "SalesOrder"("orderNumber");

-- AddForeignKey
ALTER TABLE "SalesOrder" ADD CONSTRAINT "SalesOrder_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesOrder" ADD CONSTRAINT "SalesOrder_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Added, not recreated (both tables have data), so the columns sit after the audit columns in the database, like
-- Quotation.confirmedById; schema.prisma keeps the audit columns last.
ALTER TABLE "Quotation" ADD COLUMN "salesOrderId" INTEGER;
ALTER TABLE "Invoice" ADD COLUMN "salesOrderId" INTEGER;

-- The backfill updates every quotation and invoice. Their live-update triggers would send one notification per row to
-- every open browser, so they are off until it is done (the cache triggers, one per statement, stay on).
ALTER TABLE "Quotation" DISABLE TRIGGER "Quotation_notify_quotation_change";
ALTER TABLE "Invoice" DISABLE TRIGGER "Invoice_notify_invoice_change";

-- One order per first document: every quotation, and every invoice without one (direct invoices, and imported
-- invoices whose old quotation wasn't found). The order id is the document's place when sorted by when it was made.
-- One statement, so both tables share one numbering.
WITH roots AS (
  SELECT kind, "id", row_number() OVER (ORDER BY "createdAt", kind, "id") AS "orderId"
  FROM (
    SELECT 'quotation' AS kind, "id", "createdAt" FROM "Quotation"
    UNION ALL
    SELECT 'invoice' AS kind, "id", "createdAt" FROM "Invoice" WHERE "quotationId" IS NULL
  ) AS documents
),
quotations AS (
  UPDATE "Quotation" AS q SET "salesOrderId" = r."orderId"
  FROM roots AS r
  WHERE r.kind = 'quotation' AND r."id" = q."id"
)
UPDATE "Invoice" AS i SET "salesOrderId" = r."orderId"
FROM roots AS r
WHERE r.kind = 'invoice' AND r."id" = i."id";

-- An invoice made from a quotation belongs to the quotation's order (cancelled ones too: they are its history).
UPDATE "Invoice" AS i SET "salesOrderId" = q."salesOrderId"
FROM "Quotation" AS q
WHERE i."quotationId" = q."id";

-- The orders themselves, made by whoever made the first document, when they made it.
INSERT INTO "SalesOrder" ("id", "orderNumber", "createdBy", "createdAt")
SELECT "salesOrderId", 'GPSO-' || lpad("salesOrderId"::text, greatest(7, length("salesOrderId"::text)), '0'), "createdBy", "createdAt"
FROM "Quotation"
UNION ALL
SELECT "salesOrderId", 'GPSO-' || lpad("salesOrderId"::text, greatest(7, length("salesOrderId"::text)), '0'), "createdBy", "createdAt"
FROM "Invoice"
WHERE "quotationId" IS NULL;

-- New orders continue after the highest (1 when there are none).
SELECT setval(pg_get_serial_sequence('"SalesOrder"', 'id'), COALESCE(MAX("id"), 0) + 1, false) FROM "SalesOrder";
SELECT setval('sales_order_number_seq', COALESCE(MAX("id"), 0) + 1, false) FROM "SalesOrder";

ALTER TABLE "Quotation" ENABLE TRIGGER "Quotation_notify_quotation_change";
ALTER TABLE "Invoice" ENABLE TRIGGER "Invoice_notify_invoice_change";

ALTER TABLE "Quotation" ALTER COLUMN "salesOrderId" SET NOT NULL;
ALTER TABLE "Invoice" ALTER COLUMN "salesOrderId" SET NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "Quotation_salesOrderId_key" ON "Quotation"("salesOrderId");

-- CreateIndex
CREATE INDEX "Invoice_salesOrderId_idx" ON "Invoice"("salesOrderId");

-- hand-written: at most one invoice that isn't cancelled per order, as Invoice_quotationId_live_key does per quotation.
-- The overview relies on it: an order's current invoice is its live one, else its latest cancelled one.
CREATE UNIQUE INDEX "Invoice_salesOrderId_live_key" ON "Invoice"("salesOrderId")
  WHERE "status" NOT IN ('cancelled', 'cancelledAfterFinalized');

-- AddForeignKey
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_salesOrderId_fkey" FOREIGN KEY ("salesOrderId") REFERENCES "SalesOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_salesOrderId_fkey" FOREIGN KEY ("salesOrderId") REFERENCES "SalesOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Cache invalidation: notify platform/cache/db-events.plugin.ts on any write (as scripts/migrate.ts adds them)
CREATE TRIGGER "SalesOrder_notify_change"
AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "SalesOrder"
FOR EACH STATEMENT EXECUTE FUNCTION notify_change();
