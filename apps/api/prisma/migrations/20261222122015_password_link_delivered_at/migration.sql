-- AlterTable
ALTER TABLE "password_links" ADD COLUMN     "deliveredAt" TIMESTAMP(3);

-- Links written before this column: delivery was not recorded, so they keep counting as sent
-- (the screen showed "Convite enviado" for them until now)
UPDATE "password_links" SET "deliveredAt" = "createdAt" WHERE "deliveredAt" IS NULL;
