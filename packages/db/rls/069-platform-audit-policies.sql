-- RLS-69: Platform audit events and per-staff audit saved views
--
-- platform_audit_events is append-only governance evidence: platform actors
-- can read it; writes happen only inside server-side actions under platform
-- actor context. Update/delete is rejected by trigger.
--
-- admin_audit_saved_views are private per-platform-account filter sets: each
-- platform account reads and mutates only its own rows.

ALTER TABLE platform_audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_audit_events FORCE ROW LEVEL SECURITY;
ALTER TABLE admin_audit_saved_views ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_audit_saved_views FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT ON platform_audit_events TO spareparts_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON admin_audit_saved_views TO spareparts_app;

-- ---------------------------------------------------------------------------
-- platform_audit_events: platform reads; platform-context writes; append-only
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS platform_audit_events_platform_select ON platform_audit_events;
CREATE POLICY platform_audit_events_platform_select ON platform_audit_events
FOR SELECT
USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS platform_audit_events_platform_insert ON platform_audit_events;
CREATE POLICY platform_audit_events_platform_insert ON platform_audit_events
FOR INSERT
WITH CHECK (
  app.current_actor_kind() = 'platform'
  AND actor_account_id = current_setting('app.account_id', true)
);

CREATE OR REPLACE FUNCTION app.reject_platform_audit_event_mutation() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'platform audit events are immutable';
END;
$$;

DROP TRIGGER IF EXISTS platform_audit_events_reject_mutation ON platform_audit_events;
CREATE TRIGGER platform_audit_events_reject_mutation
  BEFORE UPDATE OR DELETE ON platform_audit_events
  FOR EACH ROW EXECUTE FUNCTION app.reject_platform_audit_event_mutation();

-- ---------------------------------------------------------------------------
-- admin_audit_saved_views: owner-scoped reads and writes
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS admin_audit_saved_views_owner_select ON admin_audit_saved_views;
CREATE POLICY admin_audit_saved_views_owner_select ON admin_audit_saved_views
FOR SELECT
USING (
  app.current_actor_kind() = 'platform'
  AND account_id = current_setting('app.account_id', true)
);

DROP POLICY IF EXISTS admin_audit_saved_views_owner_insert ON admin_audit_saved_views;
CREATE POLICY admin_audit_saved_views_owner_insert ON admin_audit_saved_views
FOR INSERT
WITH CHECK (
  app.current_actor_kind() = 'platform'
  AND account_id = current_setting('app.account_id', true)
);

DROP POLICY IF EXISTS admin_audit_saved_views_owner_update ON admin_audit_saved_views;
CREATE POLICY admin_audit_saved_views_owner_update ON admin_audit_saved_views
FOR UPDATE
USING (
  app.current_actor_kind() = 'platform'
  AND account_id = current_setting('app.account_id', true)
)
WITH CHECK (
  app.current_actor_kind() = 'platform'
  AND account_id = current_setting('app.account_id', true)
);

DROP POLICY IF EXISTS admin_audit_saved_views_owner_delete ON admin_audit_saved_views;
CREATE POLICY admin_audit_saved_views_owner_delete ON admin_audit_saved_views
FOR DELETE
USING (
  app.current_actor_kind() = 'platform'
  AND account_id = current_setting('app.account_id', true)
);
