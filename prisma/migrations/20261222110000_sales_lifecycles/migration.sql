-- hand-written: sales lifecycles (docs/decisions/document-lifecycles.md), part 1: enum values only, on their own
-- because part 2 (20261222110100_sales_lifecycles_data) uses them, and a new enum value can't be used in the
-- transaction that adds it. Deletes nothing.

-- Every quotation that was autoCancelled is now expired: the same rows, the value renamed in place.
ALTER TYPE "QuotationStatus" RENAME VALUE 'autoCancelled' TO 'expired';
-- A quotation cancelled once its invoice was cancelled. No existing row has it.
ALTER TYPE "QuotationStatus" ADD VALUE IF NOT EXISTS 'cancelledAfterFinalized';

-- A sale with its units scanned and its item preparer added, and one cancelled at that stage. Part 2 maps rows to
-- 'prepared'; none can be mapped to 'cancelledAfterPrepared' (a cancelled draft's picks were released).
ALTER TYPE "InvoiceStatus" ADD VALUE IF NOT EXISTS 'prepared' AFTER 'draft';
ALTER TYPE "InvoiceStatus" ADD VALUE IF NOT EXISTS 'cancelledAfterPrepared' AFTER 'cancelled';
