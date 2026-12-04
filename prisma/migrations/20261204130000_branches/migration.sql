-- Branches (docs/plans/warehouses.md, step 2): every user belongs to one branch; branch 01 is the Main Branch, and
-- every existing user is put in it.

-- CreateTable
CREATE TABLE "Branch" (
    "id" SERIAL NOT NULL,
    "code" CHAR(2) NOT NULL,
    "name" TEXT NOT NULL,
    "createdBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "modifiedBy" TEXT,
    "modifiedAt" TIMESTAMPTZ(3),
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "Branch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Branch_code_key" ON "Branch"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Branch_name_key" ON "Branch"("name");

-- AddForeignKey
ALTER TABLE "Branch" ADD CONSTRAINT "Branch_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Branch" ADD CONSTRAINT "Branch_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- hand-written: a branch code is two digits; it goes into every new document number.
ALTER TABLE "Branch" ADD CONSTRAINT "Branch_code_check" CHECK ("code" ~ '^[0-9]{2}$');

-- hand-written: the one branch today. createdBy stays NULL: made by the system, not a signed-in user.
INSERT INTO "Branch" ("code", "name") VALUES ('01', 'Main Branch');

-- hand-written: every existing user works at the Main Branch. The column is added nullable, filled, then made
-- required. Like Product.stockVersion, it lands after the audit columns in the database (User has data and is
-- referenced by every table, so it isn't recreated); schema.prisma lists it with the other fields.
ALTER TABLE "User" ADD COLUMN "branchId" INTEGER;
UPDATE "User" SET "branchId" = (SELECT "id" FROM "Branch" WHERE "code" = '01');
ALTER TABLE "User" ALTER COLUMN "branchId" SET NOT NULL;

-- CreateIndex
CREATE INDEX "User_branchId_idx" ON "User"("branchId");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Cache invalidation: notify platform/cache/db-events.plugin.ts on any write to "Branch" (as scripts/migrate.ts adds them)
CREATE TRIGGER "Branch_notify_change"
AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "Branch"
FOR EACH STATEMENT EXECUTE FUNCTION notify_change();
