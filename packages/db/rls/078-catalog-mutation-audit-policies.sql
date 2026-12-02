-- Catalog mutation audit rows are append-only tenant-scoped governance evidence.
-- Tenants may read and insert only their own rows; platform actors may read for
-- supervisory investigation. Updates and deletes are rejected by trigger.

ALTER TABLE "CatalogMutationAudit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CatalogMutationAudit" FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT ON "CatalogMutationAudit" TO spareparts_app;

DROP POLICY IF EXISTS "tenant_catalog_mutation_audit_select" ON "CatalogMutationAudit";
CREATE POLICY "tenant_catalog_mutation_audit_select" ON "CatalogMutationAudit"
FOR SELECT
USING (
  "tenantId" = app.current_tenant_id()
  AND app.current_actor_kind() = 'tenant'
);

DROP POLICY IF EXISTS "platform_catalog_mutation_audit_select" ON "CatalogMutationAudit";
CREATE POLICY "platform_catalog_mutation_audit_select" ON "CatalogMutationAudit"
FOR SELECT
USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS "tenant_catalog_mutation_audit_insert" ON "CatalogMutationAudit";
CREATE POLICY "tenant_catalog_mutation_audit_insert" ON "CatalogMutationAudit"
FOR INSERT
WITH CHECK (
  "tenantId" = app.current_tenant_id()
  AND app.current_actor_kind() = 'tenant'
);

CREATE OR REPLACE FUNCTION app.reject_catalog_mutation_audit_mutation() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'catalog mutation audit rows are immutable';
END;
$$;

DROP TRIGGER IF EXISTS catalog_mutation_audit_reject_mutation ON "CatalogMutationAudit";
CREATE TRIGGER catalog_mutation_audit_reject_mutation
  BEFORE UPDATE OR DELETE ON "CatalogMutationAudit"
  FOR EACH ROW EXECUTE FUNCTION app.reject_catalog_mutation_audit_mutation();

REVOKE ALL ON FUNCTION app.reject_catalog_mutation_audit_mutation() FROM PUBLIC;
