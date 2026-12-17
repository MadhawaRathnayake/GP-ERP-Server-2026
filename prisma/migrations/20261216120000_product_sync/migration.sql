-- Product sync with Contentful (modules/product-sync): new nullable or defaulted columns on "Product" and one new
-- table, "ProductSync" (the sync history). No existing value changes.
-- CreateEnum
CREATE TYPE "ProductSyncKind" AS ENUM ('create', 'update', 'delete');

-- CreateEnum
CREATE TYPE "ProductSyncStatus" AS ENUM ('pending', 'synced', 'autoSynced', 'superseded');

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "brand" TEXT,
ADD COLUMN     "cmsUpdatedAt" TIMESTAMPTZ(3),
ADD COLUMN     "contentfulEntryId" TEXT,
ADD COLUMN     "discontinued" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "forSale" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "modelNumber" TEXT,
ADD COLUMN     "warrantyText" TEXT;

-- CreateTable
CREATE TABLE "ProductSync" (
    "id" SERIAL NOT NULL,
    "productId" TEXT,
    "sku" TEXT NOT NULL,
    "contentfulEntryId" TEXT NOT NULL,
    "kind" "ProductSyncKind" NOT NULL,
    "changes" JSONB NOT NULL,
    "values" JSONB NOT NULL,
    "warnings" JSONB NOT NULL DEFAULT '[]',
    "status" "ProductSyncStatus" NOT NULL DEFAULT 'pending',
    "syncedAt" TIMESTAMPTZ(3),
    "error" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "modifiedBy" TEXT,
    "modifiedAt" TIMESTAMPTZ(3),
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "ProductSync_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProductSync_status_idx" ON "ProductSync"("status");

-- CreateIndex
CREATE INDEX "ProductSync_sku_idx" ON "ProductSync"("sku");

-- CreateIndex
CREATE UNIQUE INDEX "Product_contentfulEntryId_key" ON "Product"("contentfulEntryId");

-- AddForeignKey
ALTER TABLE "ProductSync" ADD CONSTRAINT "ProductSync_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductSync" ADD CONSTRAINT "ProductSync_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductSync" ADD CONSTRAINT "ProductSync_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- hand-written: at most one pending change per SKU; a newer change supersedes the older one first.
CREATE UNIQUE INDEX "ProductSync_one_pending_per_sku" ON "ProductSync" (upper(sku)) WHERE status = 'pending';

-- Cache invalidation: notify platform/cache/db-events.plugin.ts on any write to "ProductSync" (added by scripts/migrate.ts)
CREATE TRIGGER "ProductSync_notify_change"
AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "ProductSync"
FOR EACH STATEMENT EXECUTE FUNCTION notify_change();
