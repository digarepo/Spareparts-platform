-- RLS-57: Payment coverage projection isolation
-- Blueprints: Domain Q (Payment Core Model), Domain S (Payment-Order Integrity)
--
-- Coverage projections are reconstructable financial facts. They are readable
-- by the owning customer, responsible tenant, and platform, but writes remain
-- system-mediated. Projection rows never redefine order meaning.

ALTER TABLE payment_coverage_projections ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_coverage_projections FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON payment_coverage_projections TO spareparts_app;

-- Obligation identity and immutable financial due amount cannot be repurposed.
CREATE OR REPLACE FUNCTION app.guard_payment_coverage_projection_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.order_id IS DISTINCT FROM OLD.order_id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
     OR NEW.currency IS DISTINCT FROM OLD.currency
     OR NEW.amount_due_minor IS DISTINCT FROM OLD.amount_due_minor THEN
    RAISE EXCEPTION 'coverage projection obligation identity and due amount are immutable';
  END IF;

  IF NEW.evaluated_at < OLD.evaluated_at THEN
    RAISE EXCEPTION 'coverage projection evaluation cannot move backwards in time';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS payment_coverage_projections_guard_update ON payment_coverage_projections;
CREATE TRIGGER payment_coverage_projections_guard_update
BEFORE UPDATE ON payment_coverage_projections
FOR EACH ROW EXECUTE FUNCTION app.guard_payment_coverage_projection_update();

-- Inserted projection facts must exactly match the authoritative order obligation.
CREATE OR REPLACE FUNCTION app.guard_payment_coverage_projection_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  order_tenant_id TEXT;
  order_customer_id TEXT;
  order_currency TEXT;
  order_amount_exact NUMERIC;
BEGIN
  SELECT tenant_id, customer_id, currency, total_amount::numeric * 100
  INTO order_tenant_id, order_customer_id, order_currency, order_amount_exact
  FROM orders WHERE id = NEW.order_id;

  IF order_tenant_id IS NULL THEN
    RAISE EXCEPTION 'coverage projection order obligation does not exist';
  END IF;
  IF order_tenant_id IS DISTINCT FROM NEW.tenant_id
     OR order_customer_id IS DISTINCT FROM NEW.customer_id
     OR order_currency IS DISTINCT FROM NEW.currency THEN
    RAISE EXCEPTION 'coverage projection does not match its order obligation';
  END IF;

  -- Supported payment currencies currently use two minor-unit digits. Exact
  -- numeric arithmetic prevents silent rounding of malformed order snapshots.
  IF trunc(order_amount_exact) <> order_amount_exact THEN
    RAISE EXCEPTION 'order obligation amount cannot be represented exactly in minor units';
  END IF;
  IF NEW.amount_due_minor IS DISTINCT FROM order_amount_exact::bigint THEN
    RAISE EXCEPTION 'coverage projection amount due does not equal its order obligation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS payment_coverage_projections_guard_insert ON payment_coverage_projections;
CREATE TRIGGER payment_coverage_projections_guard_insert
BEFORE INSERT ON payment_coverage_projections
FOR EACH ROW EXECUTE FUNCTION app.guard_payment_coverage_projection_insert();

DROP POLICY IF EXISTS payment_coverage_projections_customer_select ON payment_coverage_projections;
CREATE POLICY payment_coverage_projections_customer_select ON payment_coverage_projections
FOR SELECT
USING (
  app.current_actor_kind() = 'customer'
  AND customer_id = current_setting('app.current_customer_id', true)
);

DROP POLICY IF EXISTS payment_coverage_projections_tenant_select ON payment_coverage_projections;
CREATE POLICY payment_coverage_projections_tenant_select ON payment_coverage_projections
FOR SELECT
USING (
  app.current_actor_kind() = 'tenant'
  AND tenant_id = app.current_tenant_id()
);

DROP POLICY IF EXISTS payment_coverage_projections_platform_select ON payment_coverage_projections;
CREATE POLICY payment_coverage_projections_platform_select ON payment_coverage_projections
FOR SELECT
USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS payment_coverage_projections_system_all ON payment_coverage_projections;
CREATE POLICY payment_coverage_projections_system_all ON payment_coverage_projections
FOR ALL
USING (app.current_actor_kind() = 'system')
WITH CHECK (app.current_actor_kind() = 'system');
