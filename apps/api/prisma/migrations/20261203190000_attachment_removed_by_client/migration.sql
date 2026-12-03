-- The client took a file back while the office had not started reviewing (kept for the record).
-- Additive: no existing row changes.
ALTER TYPE "AttachmentReview" ADD VALUE 'REMOVED_BY_CLIENT';
