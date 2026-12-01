-- CreateEnum
CREATE TYPE "PasswordLinkKind" AS ENUM ('INVITE', 'RESET');

-- CreateTable
CREATE TABLE "password_links" (
    "id" TEXT NOT NULL,
    "kind" "PasswordLinkKind" NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "userId" TEXT,
    "clientUserId" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "password_links_tokenHash_key" ON "password_links"("tokenHash");

-- CreateIndex
CREATE INDEX "password_links_userId_idx" ON "password_links"("userId");

-- CreateIndex
CREATE INDEX "password_links_clientUserId_idx" ON "password_links"("clientUserId");

-- AddForeignKey
ALTER TABLE "password_links" ADD CONSTRAINT "password_links_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "password_links" ADD CONSTRAINT "password_links_clientUserId_fkey" FOREIGN KEY ("clientUserId") REFERENCES "client_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A link belongs to exactly one person: someone of the office or someone of a client portal
ALTER TABLE "password_links" ADD CONSTRAINT "password_links_one_subject_check"
  CHECK (("userId" IS NOT NULL) <> ("clientUserId" IS NOT NULL));
