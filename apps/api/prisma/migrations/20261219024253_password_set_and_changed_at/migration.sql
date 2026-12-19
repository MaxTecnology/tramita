-- Additive only: two nullable columns per table, then a backfill of passwordSetAt.

-- AlterTable
ALTER TABLE "client_users" ADD COLUMN     "passwordChangedAt" TIMESTAMP(3),
ADD COLUMN     "passwordSetAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "passwordChangedAt" TIMESTAMP(3),
ADD COLUMN     "passwordSetAt" TIMESTAMP(3);

-- Backfill: until now "never created a password" was "has an invite not used yet" (every path that sets a
-- password closes the open links). Everyone else already has a password: set when their last link was
-- used, or when the account was created (password typed by the office, temporary password, signup).
-- People with an invite still open stay NULL.
UPDATE "users" u
SET "passwordSetAt" = COALESCE(
  (SELECT MAX(pl."usedAt") FROM "password_links" pl WHERE pl."userId" = u."id"),
  u."createdAt"
)
WHERE NOT EXISTS (
  SELECT 1 FROM "password_links" pl
  WHERE pl."userId" = u."id" AND pl."kind" = 'INVITE' AND pl."usedAt" IS NULL
);

UPDATE "client_users" cu
SET "passwordSetAt" = COALESCE(
  (SELECT MAX(pl."usedAt") FROM "password_links" pl WHERE pl."clientUserId" = cu."id"),
  cu."createdAt"
)
WHERE NOT EXISTS (
  SELECT 1 FROM "password_links" pl
  WHERE pl."clientUserId" = cu."id" AND pl."kind" = 'INVITE' AND pl."usedAt" IS NULL
);
