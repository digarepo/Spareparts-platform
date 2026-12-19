-- Product media RLS: tenant isolation for media assets and product associations.
-- Follows the catalog tenancy boundary: rows are visible and writable only
-- inside the owning tenant context; cross-tenant identifiers fail closed.

ALTER TABLE "media_assets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "product_media" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "media_assets" FORCE ROW LEVEL SECURITY;
ALTER TABLE "product_media" FORCE ROW LEVEL SECURITY;

-- Assets are never physically deleted by the application; deletion is the
-- status/deleted_at lifecycle. Associations are detachable and therefore
-- require DELETE. All row access remains constrained by the policies below.
GRANT SELECT, INSERT, UPDATE ON "media_assets" TO spareparts_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "product_media" TO spareparts_app;

DROP POLICY IF EXISTS "tenant_isolation_media_asset_select" ON "media_assets";
CREATE POLICY "tenant_isolation_media_asset_select" ON "media_assets"
  FOR SELECT
  USING ("tenant_id" = app.current_tenant_id());

DROP POLICY IF EXISTS "tenant_isolation_media_asset_insert" ON "media_assets";
CREATE POLICY "tenant_isolation_media_asset_insert" ON "media_assets"
  FOR INSERT
  WITH CHECK ("tenant_id" = app.current_tenant_id());

DROP POLICY IF EXISTS "tenant_isolation_media_asset_update" ON "media_assets";
CREATE POLICY "tenant_isolation_media_asset_update" ON "media_assets"
  FOR UPDATE
  USING ("tenant_id" = app.current_tenant_id())
  WITH CHECK ("tenant_id" = app.current_tenant_id());

DROP POLICY IF EXISTS "tenant_isolation_media_asset_delete" ON "media_assets";
CREATE POLICY "tenant_isolation_media_asset_delete" ON "media_assets"
  FOR DELETE
  USING ("tenant_id" = app.current_tenant_id());

DROP POLICY IF EXISTS "tenant_isolation_product_media_select" ON "product_media";
CREATE POLICY "tenant_isolation_product_media_select" ON "product_media"
  FOR SELECT
  USING ("tenant_id" = app.current_tenant_id());

DROP POLICY IF EXISTS "tenant_isolation_product_media_insert" ON "product_media";
CREATE POLICY "tenant_isolation_product_media_insert" ON "product_media"
  FOR INSERT
  WITH CHECK ("tenant_id" = app.current_tenant_id());

DROP POLICY IF EXISTS "tenant_isolation_product_media_update" ON "product_media";
CREATE POLICY "tenant_isolation_product_media_update" ON "product_media"
  FOR UPDATE
  USING ("tenant_id" = app.current_tenant_id())
  WITH CHECK ("tenant_id" = app.current_tenant_id());

DROP POLICY IF EXISTS "tenant_isolation_product_media_delete" ON "product_media";
CREATE POLICY "tenant_isolation_product_media_delete" ON "product_media"
  FOR DELETE
  USING ("tenant_id" = app.current_tenant_id());
