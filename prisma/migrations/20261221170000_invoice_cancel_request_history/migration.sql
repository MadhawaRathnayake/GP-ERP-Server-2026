-- hand-written: an invoice's cancel requests and withdrawals join its Approval history, so a rejected or withdrawn
-- request keeps who asked, when and why. Only adds enum values: no row changes.

ALTER TYPE "ApprovalDecision" ADD VALUE IF NOT EXISTS 'requested';
ALTER TYPE "ApprovalDecision" ADD VALUE IF NOT EXISTS 'withdrawn';
