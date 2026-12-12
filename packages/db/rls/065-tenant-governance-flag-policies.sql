-- Platform-owned tenant governance flags represent current flag state only.
-- Historical flag changes remain immutable in tenant_governance_events.
ALTER TABLE "tenant_governance_flags" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenant_governance_flags" FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, DELETE ON "tenant_governance_flags" TO spareparts_app;

DROP POLICY IF EXISTS tenant_governance_flags_platform_select
  ON "tenant_governance_flags";
CREATE POLICY tenant_governance_flags_platform_select
  ON "tenant_governance_flags"
  FOR SELECT
  TO spareparts_app
  USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS tenant_governance_flags_platform_insert
  ON "tenant_governance_flags";
CREATE POLICY tenant_governance_flags_platform_insert
  ON "tenant_governance_flags"
  FOR INSERT
  TO spareparts_app
  WITH CHECK (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS tenant_governance_flags_platform_delete
  ON "tenant_governance_flags";
CREATE POLICY tenant_governance_flags_platform_delete
  ON "tenant_governance_flags"
  FOR DELETE
  TO spareparts_app
  USING (app.current_actor_kind() = 'platform');
