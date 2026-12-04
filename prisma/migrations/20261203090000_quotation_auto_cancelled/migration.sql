-- hand-written: QuotationStatus value autoCancelled. The server sets it once a day on active quotations that nobody has
-- dated or changed in 3 months (src/modules/quotations/quotations.expiry.ts). Reopened like cancelled. On its own: a new
-- enum value can't be used in the transaction that adds it.
ALTER TYPE "QuotationStatus" ADD VALUE 'autoCancelled';
