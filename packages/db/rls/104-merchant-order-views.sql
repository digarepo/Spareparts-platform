-- Iteration-04 merchant order view evidence. A row asserts that one staff
-- account opened one order's authorized detail; it is read evidence, never
-- order state. Tenant staff read and append only their own rows; the system
-- boundary manages lifecycle for seeding and cleanup.

BEGIN;

ALTER TABLE merchant_order_views ENABLE ROW LEVEL SECURITY;
ALTER TABLE merchant_order_views FORCE ROW LEVEL SECURITY;

-- No DELETE for the application role: view evidence is append-mostly and
-- row cleanup rides the order/account cascade, not staff mutations.
GRANT SELECT, INSERT, UPDATE ON merchant_order_views TO spareparts_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON merchant_order_views TO spareparts_bootstrap;

DROP POLICY IF EXISTS merchant_order_views_tenant_select ON merchant_order_views;
CREATE POLICY merchant_order_views_tenant_select ON merchant_order_views
FOR SELECT
USING (
  app.current_actor_kind() = 'tenant'
  AND tenant_id = nullif(current_setting('app.tenant_id', true), '')
  AND account_id = nullif(current_setting('app.account_id', true), '')
);

DROP POLICY IF EXISTS merchant_order_views_tenant_insert ON merchant_order_views;
CREATE POLICY merchant_order_views_tenant_insert ON merchant_order_views
FOR INSERT
WITH CHECK (
  app.current_actor_kind() = 'tenant'
  AND tenant_id = nullif(current_setting('app.tenant_id', true), '')
  AND account_id = nullif(current_setting('app.account_id', true), '')
);

-- Repeat opens advance last_viewed_at only; the (order, account) pair is
-- immutable so a staff actor can never rewrite another account's evidence.
DROP POLICY IF EXISTS merchant_order_views_tenant_update ON merchant_order_views;
CREATE POLICY merchant_order_views_tenant_update ON merchant_order_views
FOR UPDATE
USING (
  app.current_actor_kind() = 'tenant'
  AND tenant_id = nullif(current_setting('app.tenant_id', true), '')
  AND account_id = nullif(current_setting('app.account_id', true), '')
)
WITH CHECK (
  app.current_actor_kind() = 'tenant'
  AND tenant_id = nullif(current_setting('app.tenant_id', true), '')
  AND account_id = nullif(current_setting('app.account_id', true), '')
);

DROP POLICY IF EXISTS merchant_order_views_system_all ON merchant_order_views;
CREATE POLICY merchant_order_views_system_all ON merchant_order_views
FOR ALL
USING (app.current_actor_kind() = 'system')
WITH CHECK (app.current_actor_kind() = 'system');

COMMIT;
