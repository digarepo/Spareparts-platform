-- P05 confirmation policy shadow tables. Decision rows are written only by
-- the internal system actor through the worker boundary; tenant staff never
-- read or write them in release 1. Opt-in preferences are tenant-scoped with
-- mutations constrained to settings actors.

BEGIN;

ALTER TABLE tenant_confirmation_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_confirmation_preferences FORCE ROW LEVEL SECURITY;
ALTER TABLE order_confirmation_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_confirmation_decisions FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON tenant_confirmation_preferences TO spareparts_app;
GRANT SELECT ON order_confirmation_decisions TO spareparts_app;
-- Decision insert authority stays with the bootstrap system boundary only:
-- the application role must never fabricate policy evidence even if the API
-- layer is compromised.
GRANT SELECT, INSERT ON order_confirmation_decisions TO spareparts_bootstrap;
GRANT SELECT, INSERT, UPDATE ON tenant_confirmation_preferences TO spareparts_bootstrap;

-- opt-in preferences: tenant actors read and write their own tenant row only.
DROP POLICY IF EXISTS tenant_confirmation_preferences_tenant_select ON tenant_confirmation_preferences;
CREATE POLICY tenant_confirmation_preferences_tenant_select ON tenant_confirmation_preferences
FOR SELECT
USING (
  app.current_actor_kind() = 'tenant'
  AND tenant_id = nullif(current_setting('app.tenant_id', true), '')
);

DROP POLICY IF EXISTS tenant_confirmation_preferences_tenant_insert ON tenant_confirmation_preferences;
CREATE POLICY tenant_confirmation_preferences_tenant_insert ON tenant_confirmation_preferences
FOR INSERT
WITH CHECK (
  app.current_actor_kind() = 'tenant'
  AND tenant_id = nullif(current_setting('app.tenant_id', true), '')
);

DROP POLICY IF EXISTS tenant_confirmation_preferences_tenant_update ON tenant_confirmation_preferences;
CREATE POLICY tenant_confirmation_preferences_tenant_update ON tenant_confirmation_preferences
FOR UPDATE
USING (
  app.current_actor_kind() = 'tenant'
  AND tenant_id = nullif(current_setting('app.tenant_id', true), '')
)
WITH CHECK (
  app.current_actor_kind() = 'tenant'
  AND tenant_id = nullif(current_setting('app.tenant_id', true), '')
);

DROP POLICY IF EXISTS tenant_confirmation_preferences_system_all ON tenant_confirmation_preferences;
CREATE POLICY tenant_confirmation_preferences_system_all ON tenant_confirmation_preferences
FOR ALL
USING (app.current_actor_kind() = 'system')
WITH CHECK (app.current_actor_kind() = 'system');

-- decisions: no tenant or platform actor access in release 1; the system
-- boundary alone reads and appends. Append-only means no update or delete
-- policy exists for anyone, including system.
DROP POLICY IF EXISTS order_confirmation_decisions_system_select ON order_confirmation_decisions;
CREATE POLICY order_confirmation_decisions_system_select ON order_confirmation_decisions
FOR SELECT
USING (app.current_actor_kind() = 'system');

DROP POLICY IF EXISTS order_confirmation_decisions_system_insert ON order_confirmation_decisions;
CREATE POLICY order_confirmation_decisions_system_insert ON order_confirmation_decisions
FOR INSERT
WITH CHECK (app.current_actor_kind() = 'system');

COMMIT;
