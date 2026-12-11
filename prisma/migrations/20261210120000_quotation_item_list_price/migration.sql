-- The product's price on each quotation line, kept beside unitPrice so a special price can be told apart. Adds a
-- nullable column only; no row is changed or removed. Lines saved before have null: their list price wasn't kept.
ALTER TABLE "QuotationItem" ADD COLUMN "listPrice" DECIMAL(14,2);
