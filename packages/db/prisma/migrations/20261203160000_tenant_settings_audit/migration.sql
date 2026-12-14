-- Tenant-owned store profile description plus append-only settings audit evidence.

ALTER TABLE "Tenant" ADD COLUMN IF NOT EXISTS "description" TEXT;

CREATE TABLE IF NOT EXISTS "TenantSettingsAudit" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "intent" TEXT NOT NULL DEFAULT 'tenant_settings_update',
  "changedKeys" TEXT[] NOT NULL,
  "beforeValues" JSONB,
  "afterValues" JSONB,
  "outcome" TEXT NOT NULL,
  "actorAccountId" TEXT,
  "actorType" TEXT NOT NULL DEFAULT 'tenant',
  "reason" TEXT,
  "failureReason" TEXT,
  "correlationId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "TenantSettingsAudit_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "TenantSettingsAudit_tenantId_createdAt_idx" ON "TenantSettingsAudit"("tenantId", "createdAt");
