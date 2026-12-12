-- Platform tenant governance events are append-only audit records.
ALTER TABLE "tenant_governance_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenant_governance_events" FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT ON "tenant_governance_events" TO spareparts_app;

CREATE OR REPLACE FUNCTION app.reject_tenant_governance_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'tenant governance events are immutable';
END;
$$;

DROP TRIGGER IF EXISTS tenant_governance_events_reject_mutation
  ON "tenant_governance_events";
CREATE TRIGGER tenant_governance_events_reject_mutation
BEFORE UPDATE OR DELETE ON "tenant_governance_events"
FOR EACH ROW EXECUTE FUNCTION app.reject_tenant_governance_mutation();

DROP POLICY IF EXISTS tenant_governance_events_platform_select
  ON "tenant_governance_events";
CREATE POLICY tenant_governance_events_platform_select
  ON "tenant_governance_events"
  FOR SELECT
  TO spareparts_app
  USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS tenant_governance_events_platform_insert
  ON "tenant_governance_events";
CREATE POLICY tenant_governance_events_platform_insert
  ON "tenant_governance_events"
  FOR INSERT
  TO spareparts_app
  WITH CHECK (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS tenant_governance_events_immutable_update
  ON "tenant_governance_events";
CREATE POLICY tenant_governance_events_immutable_update
  ON "tenant_governance_events"
  FOR UPDATE
  TO PUBLIC
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS tenant_governance_events_immutable_delete
  ON "tenant_governance_events";
CREATE POLICY tenant_governance_events_immutable_delete
  ON "tenant_governance_events"
  FOR DELETE
  TO PUBLIC
  USING (false);
