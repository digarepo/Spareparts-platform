-- Tenant settings audit rows are append-only tenant-scoped governance evidence.
-- Tenants may read their own rows. Inserts are permitted for the owning tenant
-- or platform/system authority; updates and deletes are rejected by trigger.

ALTER TABLE "TenantSettingsAudit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TenantSettingsAudit" FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT ON "TenantSettingsAudit" TO spareparts_app;

DROP POLICY IF EXISTS "tenant_settings_audit_select" ON "TenantSettingsAudit";
CREATE POLICY "tenant_settings_audit_select" ON "TenantSettingsAudit"
FOR SELECT
USING (
  "tenantId" = app.current_tenant_id()
  AND app.current_actor_kind() = 'tenant'
);

DROP POLICY IF EXISTS "platform_settings_audit_select" ON "TenantSettingsAudit";
CREATE POLICY "platform_settings_audit_select" ON "TenantSettingsAudit"
FOR SELECT
USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS "tenant_settings_audit_insert" ON "TenantSettingsAudit";
CREATE POLICY "tenant_settings_audit_insert" ON "TenantSettingsAudit"
FOR INSERT
WITH CHECK (
  (
    app.current_actor_kind() = 'tenant'
    AND "tenantId" = app.current_tenant_id()
  )
  OR app.current_actor_kind() = 'platform'
);

CREATE OR REPLACE FUNCTION app.reject_tenant_settings_audit_mutation() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'tenant settings audit rows are immutable';
END;
$$;

DROP TRIGGER IF EXISTS tenant_settings_audit_reject_mutation ON "TenantSettingsAudit";
CREATE TRIGGER tenant_settings_audit_reject_mutation
  BEFORE UPDATE OR DELETE ON "TenantSettingsAudit"
  FOR EACH ROW EXECUTE FUNCTION app.reject_tenant_settings_audit_mutation();

REVOKE ALL ON FUNCTION app.reject_tenant_settings_audit_mutation() FROM PUBLIC;
