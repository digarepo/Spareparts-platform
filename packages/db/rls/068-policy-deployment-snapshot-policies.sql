ALTER TABLE "policy_deployment_snapshots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "policy_deployment_snapshots" FORCE ROW LEVEL SECURITY;
GRANT SELECT ON "policy_deployment_snapshots" TO spareparts_app;
DROP POLICY IF EXISTS "policy_snapshots_platform_select" ON "policy_deployment_snapshots";
CREATE POLICY "policy_snapshots_platform_select" ON "policy_deployment_snapshots"
  FOR SELECT TO spareparts_app USING (app.current_actor_kind() = 'platform');
CREATE OR REPLACE FUNCTION app.reject_policy_snapshot_mutation() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'policy deployment snapshots are immutable';
END;
$$;
DROP TRIGGER IF EXISTS policy_snapshots_reject_mutation ON "policy_deployment_snapshots";
CREATE TRIGGER policy_snapshots_reject_mutation
  BEFORE UPDATE OR DELETE ON "policy_deployment_snapshots"
  FOR EACH ROW EXECUTE FUNCTION app.reject_policy_snapshot_mutation();
