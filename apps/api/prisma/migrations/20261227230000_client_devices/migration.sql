-- CreateEnum
CREATE TYPE "DevicePlatform" AS ENUM ('IOS', 'ANDROID');

-- CreateTable
CREATE TABLE "client_devices" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "clientUserId" TEXT NOT NULL,
    "platform" "DevicePlatform" NOT NULL,
    "model" TEXT NOT NULL,
    "appVersion" TEXT NOT NULL,
    "pushToken" TEXT,
    "generation" INTEGER NOT NULL DEFAULT 1,
    "previousGeneration" INTEGER,
    "rotatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sessionVersion" INTEGER NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "lastUsedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_devices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "client_devices_clientUserId_idx" ON "client_devices"("clientUserId");

-- CreateIndex
CREATE INDEX "client_devices_organizationId_idx" ON "client_devices"("organizationId");

-- AddForeignKey
ALTER TABLE "client_devices" ADD CONSTRAINT "client_devices_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_devices" ADD CONSTRAINT "client_devices_clientUserId_fkey" FOREIGN KEY ("clientUserId") REFERENCES "client_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

