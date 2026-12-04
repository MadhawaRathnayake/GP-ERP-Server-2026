-- hand-written: Product_notify_product_change (20261116120000) skips stock-only changes, which live stock already
-- announces. changedAtMs (20261203110000) is set by the database on every write, a stock change too, so it must be
-- left out of the comparison as well; otherwise every stock movement is also announced as a product change.
DROP TRIGGER "Product_notify_product_change" ON "Product";

CREATE TRIGGER "Product_notify_product_change"
AFTER UPDATE ON "Product"
FOR EACH ROW
WHEN (
  (to_jsonb(OLD) - 'stockInHand' - 'stockVersion' - 'modifiedBy' - 'modifiedAt' - 'changedAtMs')
    IS DISTINCT FROM (to_jsonb(NEW) - 'stockInHand' - 'stockVersion' - 'modifiedBy' - 'modifiedAt' - 'changedAtMs')
)
EXECUTE FUNCTION notify_document_change('product_change');
