-- Merchant tenant logo reference (Release 1 pilot gap closure).
--
-- The logo is a governed reference to the shared media asset pipeline:
-- objects are immutable, replacement means a new asset row, and the previous
-- asset transitions to deleted in the same transaction as the reference
-- swap. The reference is nullable because most pilot merchants have no logo;
-- the dashboard falls back to brand initials in that case.

ALTER TABLE "Tenant" ADD COLUMN "logoMediaAssetId" TEXT;

-- Restrict rather than cascade: media asset rows are never hard-deleted in
-- the active posture, and the reference must never outlive its asset row.
ALTER TABLE "Tenant"
  ADD CONSTRAINT "Tenant_logoMediaAssetId_fkey"
  FOREIGN KEY ("logoMediaAssetId")
  REFERENCES "media_assets"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "Tenant_logoMediaAssetId_idx" ON "Tenant"("logoMediaAssetId");
