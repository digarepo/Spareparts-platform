-- Platform staff governance events are append-only audit records.
ALTER TABLE "staff_governance_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "staff_governance_events" FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT ON "staff_governance_events" TO spareparts_app;

CREATE OR REPLACE FUNCTION app.reject_staff_governance_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'staff governance events are immutable';
END;
$$;

DROP TRIGGER IF EXISTS staff_governance_events_reject_mutation
  ON "staff_governance_events";
CREATE TRIGGER staff_governance_events_reject_mutation
BEFORE UPDATE OR DELETE ON "staff_governance_events"
FOR EACH ROW EXECUTE FUNCTION app.reject_staff_governance_mutation();

DROP POLICY IF EXISTS staff_governance_events_platform_select
  ON "staff_governance_events";
CREATE POLICY staff_governance_events_platform_select
  ON "staff_governance_events"
  FOR SELECT
  TO spareparts_app
  USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS staff_governance_events_platform_insert
  ON "staff_governance_events";
CREATE POLICY staff_governance_events_platform_insert
  ON "staff_governance_events"
  FOR INSERT
  TO spareparts_app
  WITH CHECK (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS staff_governance_events_immutable_update
  ON "staff_governance_events";
CREATE POLICY staff_governance_events_immutable_update
  ON "staff_governance_events"
  FOR UPDATE
  TO PUBLIC
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS staff_governance_events_immutable_delete
  ON "staff_governance_events";
CREATE POLICY staff_governance_events_immutable_delete
  ON "staff_governance_events"
  FOR DELETE
  TO PUBLIC
  USING (false);

-- Platform actors may remove role assignments only on platform-scope accounts.
-- The historical assignment remains auditable through staff_governance_events.
DROP POLICY IF EXISTS account_role_platform_delete ON "AccountRole";
CREATE POLICY account_role_platform_delete ON "AccountRole"
FOR DELETE
USING (
  EXISTS (
    SELECT 1 FROM "Account" a
    WHERE a.id = "AccountRole"."accountId"
      AND app.current_actor_kind() = 'platform'
      AND a."scopeCode" = 'platform'
  )
);
