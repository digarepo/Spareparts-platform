-- Taxonomy ownership isolation (Domain I): platform taxonomy is shared structure,
-- tenant-defined taxonomy remains visible only inside its owning tenant.

DROP POLICY IF EXISTS "platform_taxonomy_select" ON "Taxonomy";
DROP POLICY IF EXISTS "platform_taxonomy_mutate" ON "Taxonomy";
DROP POLICY IF EXISTS "public_read_taxonomy_navigation" ON "Taxonomy";
DROP POLICY IF EXISTS "tenant_taxonomy_select" ON "Taxonomy";
DROP POLICY IF EXISTS "tenant_taxonomy_insert" ON "Taxonomy";
DROP POLICY IF EXISTS "tenant_taxonomy_update" ON "Taxonomy";
DROP POLICY IF EXISTS "tenant_taxonomy_delete" ON "Taxonomy";
DROP POLICY IF EXISTS "platform_taxonomy_admin_select" ON "Taxonomy";
DROP POLICY IF EXISTS "platform_taxonomy_admin_mutate" ON "Taxonomy";

CREATE POLICY "public_read_taxonomy_navigation" ON "Taxonomy"
FOR SELECT
USING (
  "isPlatformOwned" = true
  AND "tenantId" IS NULL
  AND "deletedAt" IS NULL
  AND app.current_actor_kind() IN ('public', 'customer')
);

CREATE POLICY "tenant_taxonomy_select" ON "Taxonomy"
FOR SELECT
USING (
  app.current_actor_kind() = 'tenant'
  AND "deletedAt" IS NULL
  AND (
    ("isPlatformOwned" = true AND "tenantId" IS NULL)
    OR "tenantId" = app.current_tenant_id()
  )
);

CREATE POLICY "tenant_taxonomy_insert" ON "Taxonomy"
FOR INSERT
WITH CHECK (
  app.current_actor_kind() = 'tenant'
  AND "tenantId" = app.current_tenant_id()
  AND "isPlatformOwned" = false
);

CREATE POLICY "tenant_taxonomy_update" ON "Taxonomy"
FOR UPDATE
USING (
  app.current_actor_kind() = 'tenant'
  AND "tenantId" = app.current_tenant_id()
  AND "isPlatformOwned" = false
)
WITH CHECK (
  app.current_actor_kind() = 'tenant'
  AND "tenantId" = app.current_tenant_id()
  AND "isPlatformOwned" = false
);

CREATE POLICY "tenant_taxonomy_delete" ON "Taxonomy"
FOR DELETE
USING (
  app.current_actor_kind() = 'tenant'
  AND "tenantId" = app.current_tenant_id()
  AND "isPlatformOwned" = false
);

CREATE POLICY "platform_taxonomy_admin_select" ON "Taxonomy"
FOR SELECT
USING (app.current_actor_kind() = 'platform');

CREATE POLICY "platform_taxonomy_admin_mutate" ON "Taxonomy"
FOR ALL
USING (app.current_actor_kind() = 'platform')
WITH CHECK (
  app.current_actor_kind() = 'platform'
  AND "isPlatformOwned" = true
  AND "tenantId" IS NULL
);
