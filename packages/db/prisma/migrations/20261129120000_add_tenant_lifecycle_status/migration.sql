-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'active';

-- CreateIndex
CREATE INDEX "Tenant_status_createdAt_idx" ON "Tenant"("status", "createdAt");

-- AddCheck
ALTER TABLE "Tenant" ADD CONSTRAINT "Tenant_status_closed_set" CHECK ("status" IN ('active', 'suspended'));
