-- hand-written: payment terms are no longer used: the invoice's payment method says how the customer pays.
-- Approved by the owner on 2026-12-14, knowing it deletes the stored values (imported old ones included).
-- Delivery location stays.

ALTER TABLE "Quotation" DROP COLUMN "paymentTerms";
ALTER TABLE "Invoice" DROP COLUMN "paymentTerms";
DROP TYPE "PaymentTerms";
