-- Add explicit taxonomy ownership required by Domain I.
-- Existing rows predate tenant-defined taxonomies and are platform-owned shared navigation.
ALTER TABLE "Taxonomy" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "Taxonomy" ADD COLUMN IF NOT EXISTS "isPlatformOwned" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Taxonomy" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);

ALTER TABLE "Taxonomy"
  ADD CONSTRAINT "Taxonomy_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX IF NOT EXISTS "Taxonomy_tenantId_parentId_idx" ON "Taxonomy"("tenantId", "parentId");
CREATE INDEX IF NOT EXISTS "Taxonomy_isPlatformOwned_idx" ON "Taxonomy"("isPlatformOwned");
