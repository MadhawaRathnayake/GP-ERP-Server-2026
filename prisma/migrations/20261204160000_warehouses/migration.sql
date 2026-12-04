-- Warehouses (docs/plans/warehouses.md, step 5a): where stock physically is. Main holds today's stock (moved there in
-- step 5b); Replacement holds the technical team's replacement stock (imported in step 9).

-- CreateTable
CREATE TABLE "Warehouse" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "createdBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "modifiedBy" TEXT,
    "modifiedAt" TIMESTAMPTZ(3),
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "Warehouse_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Warehouse_name_key" ON "Warehouse"("name");

-- AddForeignKey
ALTER TABLE "Warehouse" ADD CONSTRAINT "Warehouse_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Warehouse" ADD CONSTRAINT "Warehouse_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- hand-written: the two warehouses today. createdBy stays NULL: made by the system, not a signed-in user.
INSERT INTO "Warehouse" ("name") VALUES ('Main'), ('Replacement');

-- Cache invalidation: notify platform/cache/db-events.plugin.ts on any write to "Warehouse" (as scripts/migrate.ts adds them)
CREATE TRIGGER "Warehouse_notify_change"
AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "Warehouse"
FOR EACH STATEMENT EXECUTE FUNCTION notify_change();
