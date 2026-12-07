-- Who brought a GP item in, when it isn't the customer on its invoice (an end user claiming on a dealer's sale): their
-- name, and optionally phone, address and a note, kept in case the claim is questioned (after-sales plan, D18). The
-- note's customer stays the buyer. Existing notes have none.

-- AlterTable
ALTER TABLE "RepairReceivedNote" ADD COLUMN     "requesterAddress" TEXT,
ADD COLUMN     "requesterName" TEXT,
ADD COLUMN     "requesterNote" TEXT,
ADD COLUMN     "requesterPhone" TEXT;

-- ─── hand-written ───

-- A requester has a name, which isn't blank; the other fields only with it. Never on a non-GP item, whose typed
-- customer is the person who brought it. (repair-received-notes.rules.ts, requesterProblems, says the same to the user.)
ALTER TABLE "RepairReceivedNote" ADD CONSTRAINT "RepairReceivedNote_requester_check" CHECK (
  CASE WHEN "requesterName" IS NULL
    THEN "requesterPhone" IS NULL AND "requesterAddress" IS NULL AND "requesterNote" IS NULL
    ELSE btrim("requesterName") <> '' AND NOT "isNonGp"
  END
);
