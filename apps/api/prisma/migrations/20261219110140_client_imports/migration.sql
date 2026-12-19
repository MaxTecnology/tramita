-- CreateEnum
CREATE TYPE "ClientImportStatus" AS ENUM ('PREVIEW', 'QUEUED', 'RUNNING', 'DONE', 'FAILED');

-- CreateEnum
CREATE TYPE "ClientImportRowStatus" AS ENUM ('READY', 'SKIPPED', 'ERROR', 'CREATED');

-- CreateTable
CREATE TABLE "client_imports" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "createdById" TEXT,
    "fileName" TEXT NOT NULL,
    "status" "ClientImportStatus" NOT NULL DEFAULT 'PREVIEW',
    "totalRows" INTEGER NOT NULL,
    "readyRows" INTEGER NOT NULL,
    "skippedRows" INTEGER NOT NULL,
    "errorRows" INTEGER NOT NULL,
    "createdCount" INTEGER NOT NULL DEFAULT 0,
    "headers" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "client_imports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_import_rows" (
    "id" TEXT NOT NULL,
    "importId" TEXT NOT NULL,
    "rowNumber" INTEGER NOT NULL,
    "status" "ClientImportRowStatus" NOT NULL,
    "data" JSONB,
    "original" JSONB NOT NULL,
    "problems" JSONB NOT NULL,
    "clientId" TEXT,

    CONSTRAINT "client_import_rows_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "client_imports_organizationId_createdAt_idx" ON "client_imports"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "client_import_rows_importId_status_idx" ON "client_import_rows"("importId", "status");

-- CreateIndex
CREATE INDEX "client_import_rows_clientId_idx" ON "client_import_rows"("clientId");

-- CreateIndex
CREATE UNIQUE INDEX "client_import_rows_importId_rowNumber_key" ON "client_import_rows"("importId", "rowNumber");

-- AddForeignKey
ALTER TABLE "client_imports" ADD CONSTRAINT "client_imports_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_imports" ADD CONSTRAINT "client_imports_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_import_rows" ADD CONSTRAINT "client_import_rows_importId_fkey" FOREIGN KEY ("importId") REFERENCES "client_imports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_import_rows" ADD CONSTRAINT "client_import_rows_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE SET NULL ON UPDATE CASCADE;
