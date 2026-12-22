-- CreateEnum
CREATE TYPE "TemplateImportStatus" AS ENUM ('PREVIEW', 'IMPORTED');

-- CreateTable
CREATE TABLE "template_imports" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "createdById" TEXT,
    "confirmedById" TEXT,
    "fileName" TEXT NOT NULL,
    "fileSha256" TEXT NOT NULL,
    "status" "TemplateImportStatus" NOT NULL DEFAULT 'PREVIEW',
    "payload" JSONB,
    "preview" JSONB NOT NULL,
    "recurringToCreate" INTEGER NOT NULL,
    "osToCreate" INTEGER NOT NULL,
    "skipped" INTEGER NOT NULL,
    "errors" INTEGER NOT NULL,
    "result" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedAt" TIMESTAMP(3),

    CONSTRAINT "template_imports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "template_imports_organizationId_createdAt_idx" ON "template_imports"("organizationId", "createdAt");

-- AddForeignKey
ALTER TABLE "template_imports" ADD CONSTRAINT "template_imports_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "template_imports" ADD CONSTRAINT "template_imports_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "template_imports" ADD CONSTRAINT "template_imports_confirmedById_fkey" FOREIGN KEY ("confirmedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
