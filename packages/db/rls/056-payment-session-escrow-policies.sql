-- RLS-56: Payment session, split, and escrow isolation
-- Blueprints: Domain Q (Payment Core Model), Domain R (Payment Authority),
--             Domain S (Payment-Order Integrity)
--
-- A payment session is a customer-facing coordination artifact. Tenant
-- obligation meaning remains isolated in immutable splits and escrow control
-- records. Financial writes are system-mediated; tenants never control funds.

ALTER TABLE payment_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_sessions FORCE ROW LEVEL SECURITY;
ALTER TABLE payment_session_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_session_orders FORCE ROW LEVEL SECURITY;
ALTER TABLE payment_session_splits ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_session_splits FORCE ROW LEVEL SECURITY;
ALTER TABLE payment_escrow_controls ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_escrow_controls FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON payment_sessions, payment_session_orders, payment_session_splits, payment_escrow_controls TO spareparts_app;

-- ---------------------------------------------------------------------------
-- Lifecycle and immutability guards
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.guard_payment_session_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.customer_id IS DISTINCT FROM OLD.customer_id
     OR NEW.currency IS DISTINCT FROM OLD.currency
     OR NEW.total_amount_minor IS DISTINCT FROM OLD.total_amount_minor
     OR NEW.provider IS DISTINCT FROM OLD.provider
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR NEW.request_fingerprint IS DISTINCT FROM OLD.request_fingerprint THEN
    RAISE EXCEPTION 'payment session ownership, amount, provider, and idempotency are immutable';
  END IF;

  IF OLD.provider_session_reference IS NOT NULL
     AND NEW.provider_session_reference IS DISTINCT FROM OLD.provider_session_reference THEN
    RAISE EXCEPTION 'provider session reference cannot be reassigned';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (OLD.status = 'pending' AND NEW.status IN ('processing', 'failed', 'cancelled', 'expired')) OR
      (OLD.status = 'processing' AND NEW.status IN ('authorized', 'held', 'succeeded', 'failed', 'cancelled', 'expired')) OR
      (OLD.status = 'authorized' AND NEW.status IN ('held', 'succeeded', 'cancelled', 'expired')) OR
      (OLD.status = 'held' AND NEW.status IN ('succeeded', 'cancelled', 'refunded')) OR
      (OLD.status = 'succeeded' AND NEW.status = 'refunded')
    ) THEN
      RAISE EXCEPTION 'invalid payment session status transition: % -> %', OLD.status, NEW.status;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS payment_sessions_guard_update ON payment_sessions;
CREATE TRIGGER payment_sessions_guard_update
BEFORE UPDATE ON payment_sessions
FOR EACH ROW EXECUTE FUNCTION app.guard_payment_session_update();

CREATE OR REPLACE FUNCTION app.guard_payment_session_split_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'payment session splits are immutable';
END;
$$;

DROP TRIGGER IF EXISTS payment_session_splits_guard_update ON payment_session_splits;
CREATE TRIGGER payment_session_splits_guard_update
BEFORE UPDATE ON payment_session_splits
FOR EACH ROW EXECUTE FUNCTION app.guard_payment_session_split_update();

CREATE OR REPLACE FUNCTION app.guard_payment_session_order_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'payment session order links are immutable';
END;
$$;

DROP TRIGGER IF EXISTS payment_session_orders_guard_update ON payment_session_orders;
CREATE TRIGGER payment_session_orders_guard_update
BEFORE UPDATE ON payment_session_orders
FOR EACH ROW EXECUTE FUNCTION app.guard_payment_session_order_update();

CREATE OR REPLACE FUNCTION app.guard_payment_escrow_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.payment_session_id IS DISTINCT FROM OLD.payment_session_id
     OR NEW.payment_split_id IS DISTINCT FROM OLD.payment_split_id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.currency IS DISTINCT FROM OLD.currency
     OR NEW.amount_minor IS DISTINCT FROM OLD.amount_minor THEN
    RAISE EXCEPTION 'escrow obligation reference and amount are immutable';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (OLD.status = 'held' AND NEW.status IN ('in_escrow', 'released', 'returned')) OR
      (OLD.status = 'in_escrow' AND NEW.status IN ('released', 'returned'))
    ) THEN
      RAISE EXCEPTION 'invalid escrow status transition: % -> %', OLD.status, NEW.status;
    END IF;
  END IF;

  IF OLD.resolution IS NOT NULL AND NEW.resolution IS DISTINCT FROM OLD.resolution THEN
    RAISE EXCEPTION 'escrow resolution cannot be rewritten';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS payment_escrow_controls_guard_update ON payment_escrow_controls;
CREATE TRIGGER payment_escrow_controls_guard_update
BEFORE UPDATE ON payment_escrow_controls
FOR EACH ROW EXECUTE FUNCTION app.guard_payment_escrow_update();

-- Extend the payment/update guards introduced in RLS-55 with session-reference
-- immutability while preserving their original transition rules.
CREATE OR REPLACE FUNCTION app.guard_payment_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.order_id IS DISTINCT FROM OLD.order_id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
     OR NEW.currency IS DISTINCT FROM OLD.currency
     OR NEW.amount_minor IS DISTINCT FROM OLD.amount_minor
     OR NEW.payment_session_id IS DISTINCT FROM OLD.payment_session_id THEN
    RAISE EXCEPTION 'payment obligation reference, session link, and amount are immutable';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (OLD.status = 'pending' AND NEW.status IN ('processing', 'failed', 'cancelled', 'expired')) OR
      (OLD.status = 'processing' AND NEW.status IN ('authorized', 'held', 'succeeded', 'failed', 'cancelled', 'expired')) OR
      (OLD.status = 'authorized' AND NEW.status IN ('held', 'succeeded', 'cancelled', 'expired')) OR
      (OLD.status = 'held' AND NEW.status IN ('succeeded', 'cancelled', 'refunded')) OR
      (OLD.status = 'succeeded' AND NEW.status = 'refunded')
    ) THEN
      RAISE EXCEPTION 'invalid payment status transition: % -> %', OLD.status, NEW.status;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION app.guard_payment_provider_event_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.provider IS DISTINCT FROM OLD.provider
     OR NEW.provider_event_id IS DISTINCT FROM OLD.provider_event_id
     OR NEW.event_type IS DISTINCT FROM OLD.event_type
     OR NEW.occurred_at IS DISTINCT FROM OLD.occurred_at
     OR NEW.raw_payload IS DISTINCT FROM OLD.raw_payload
     OR NEW.payment_id IS DISTINCT FROM OLD.payment_id
     OR NEW.payment_attempt_id IS DISTINCT FROM OLD.payment_attempt_id
     OR NEW.payment_session_id IS DISTINCT FROM OLD.payment_session_id THEN
    RAISE EXCEPTION 'provider event audit evidence is immutable';
  END IF;
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- Write-time consistency guards
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.guard_payment_session_order_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  session_customer_id TEXT;
  order_customer_id TEXT;
BEGIN
  SELECT customer_id INTO session_customer_id FROM payment_sessions WHERE id = NEW.payment_session_id;
  SELECT customer_id INTO order_customer_id FROM orders WHERE id = NEW.order_id;

  IF session_customer_id IS NULL OR order_customer_id IS NULL THEN
    RAISE EXCEPTION 'payment session order link references missing session or order';
  END IF;
  IF session_customer_id IS DISTINCT FROM order_customer_id THEN
    RAISE EXCEPTION 'payment session order customer does not match session customer';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS payment_session_orders_guard_insert ON payment_session_orders;
CREATE TRIGGER payment_session_orders_guard_insert
BEFORE INSERT ON payment_session_orders
FOR EACH ROW EXECUTE FUNCTION app.guard_payment_session_order_insert();

CREATE OR REPLACE FUNCTION app.guard_payment_session_split_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  session_customer_id TEXT;
  session_currency TEXT;
  order_customer_id TEXT;
  order_tenant_id TEXT;
  order_amount_exact NUMERIC;
BEGIN
  SELECT customer_id, currency INTO session_customer_id, session_currency
  FROM payment_sessions WHERE id = NEW.payment_session_id;
  SELECT customer_id, tenant_id, total_amount::numeric * 100
  INTO order_customer_id, order_tenant_id, order_amount_exact
  FROM orders WHERE id = NEW.order_id;

  IF session_customer_id IS NULL OR order_customer_id IS NULL THEN
    RAISE EXCEPTION 'payment session split references missing session or order';
  END IF;
  IF session_customer_id IS DISTINCT FROM order_customer_id
     OR order_tenant_id IS DISTINCT FROM NEW.tenant_id
     OR session_currency IS DISTINCT FROM NEW.currency THEN
    RAISE EXCEPTION 'payment session split does not match its order obligation';
  END IF;

  -- Supported payment currencies currently use two minor-unit digits. Exact
  -- numeric arithmetic prevents silent rounding of malformed order snapshots.
  IF trunc(order_amount_exact) <> order_amount_exact THEN
    RAISE EXCEPTION 'order obligation amount cannot be represented exactly in minor units';
  END IF;
  IF NEW.amount_minor IS DISTINCT FROM order_amount_exact::bigint THEN
    RAISE EXCEPTION 'payment session split amount does not equal its order obligation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS payment_session_splits_guard_insert ON payment_session_splits;
CREATE TRIGGER payment_session_splits_guard_insert
BEFORE INSERT ON payment_session_splits
FOR EACH ROW EXECUTE FUNCTION app.guard_payment_session_split_insert();

CREATE OR REPLACE FUNCTION app.guard_payment_session_split_set_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  expected_total BIGINT;
  actual_total BIGINT;
  split_count BIGINT;
BEGIN
  SELECT total_amount_minor INTO expected_total
  FROM payment_sessions WHERE id = NEW.id;
  SELECT COUNT(*), COALESCE(SUM(amount_minor), 0)
  INTO split_count, actual_total
  FROM payment_session_splits
  WHERE payment_session_id = NEW.id;

  IF split_count = 0 THEN
    RAISE EXCEPTION 'payment session must contain at least one tenant split';
  END IF;
  IF actual_total IS DISTINCT FROM expected_total THEN
    RAISE EXCEPTION 'payment session split sum % does not equal session total %', actual_total, expected_total;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS payment_sessions_complete_splits ON payment_sessions;
CREATE CONSTRAINT TRIGGER payment_sessions_complete_splits
AFTER INSERT ON payment_sessions
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION app.guard_payment_session_split_set_integrity();

CREATE OR REPLACE FUNCTION app.guard_payment_escrow_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  split_tenant_id TEXT;
  split_amount_minor BIGINT;
  split_currency TEXT;
BEGIN
  SELECT tenant_id, amount_minor, currency INTO split_tenant_id, split_amount_minor, split_currency
  FROM payment_session_splits WHERE id = NEW.payment_split_id;

  IF split_tenant_id IS NULL THEN
    RAISE EXCEPTION 'escrow payment split does not exist';
  END IF;
  IF split_tenant_id IS DISTINCT FROM NEW.tenant_id
     OR split_amount_minor IS DISTINCT FROM NEW.amount_minor
     OR split_currency IS DISTINCT FROM NEW.currency THEN
    RAISE EXCEPTION 'escrow control does not match its tenant split';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS payment_escrow_controls_guard_insert ON payment_escrow_controls;
CREATE TRIGGER payment_escrow_controls_guard_insert
BEFORE INSERT ON payment_escrow_controls
FOR EACH ROW EXECUTE FUNCTION app.guard_payment_escrow_insert();

-- ---------------------------------------------------------------------------
-- payment_sessions policies
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS payment_sessions_customer_select ON payment_sessions;
CREATE POLICY payment_sessions_customer_select ON payment_sessions
FOR SELECT
USING (
  app.current_actor_kind() = 'customer'
  AND customer_id = current_setting('app.current_customer_id', true)
);

DROP POLICY IF EXISTS payment_sessions_platform_select ON payment_sessions;
CREATE POLICY payment_sessions_platform_select ON payment_sessions
FOR SELECT
USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS payment_sessions_system_all ON payment_sessions;
CREATE POLICY payment_sessions_system_all ON payment_sessions
FOR ALL
USING (app.current_actor_kind() = 'system')
WITH CHECK (app.current_actor_kind() = 'system');

-- ---------------------------------------------------------------------------
-- payment_session_orders policies
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS payment_session_orders_customer_select ON payment_session_orders;
CREATE POLICY payment_session_orders_customer_select ON payment_session_orders
FOR SELECT
USING (
  app.current_actor_kind() = 'customer'
  AND payment_session_id IN (
    SELECT id FROM payment_sessions
    WHERE customer_id = current_setting('app.current_customer_id', true)
  )
);

DROP POLICY IF EXISTS payment_session_orders_platform_select ON payment_session_orders;
CREATE POLICY payment_session_orders_platform_select ON payment_session_orders
FOR SELECT
USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS payment_session_orders_system_all ON payment_session_orders;
CREATE POLICY payment_session_orders_system_all ON payment_session_orders
FOR ALL
USING (app.current_actor_kind() = 'system')
WITH CHECK (app.current_actor_kind() = 'system');

-- ---------------------------------------------------------------------------
-- payment_session_splits policies
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS payment_session_splits_customer_select ON payment_session_splits;
CREATE POLICY payment_session_splits_customer_select ON payment_session_splits
FOR SELECT
USING (
  app.current_actor_kind() = 'customer'
  AND payment_session_id IN (
    SELECT id FROM payment_sessions
    WHERE customer_id = current_setting('app.current_customer_id', true)
  )
);

DROP POLICY IF EXISTS payment_session_splits_tenant_select ON payment_session_splits;
CREATE POLICY payment_session_splits_tenant_select ON payment_session_splits
FOR SELECT
USING (
  app.current_actor_kind() = 'tenant'
  AND tenant_id = app.current_tenant_id()
);

DROP POLICY IF EXISTS payment_session_splits_platform_select ON payment_session_splits;
CREATE POLICY payment_session_splits_platform_select ON payment_session_splits
FOR SELECT
USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS payment_session_splits_system_all ON payment_session_splits;
CREATE POLICY payment_session_splits_system_all ON payment_session_splits
FOR ALL
USING (app.current_actor_kind() = 'system')
WITH CHECK (app.current_actor_kind() = 'system');

-- ---------------------------------------------------------------------------
-- payment_escrow_controls policies
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS payment_escrow_controls_customer_select ON payment_escrow_controls;
CREATE POLICY payment_escrow_controls_customer_select ON payment_escrow_controls
FOR SELECT
USING (
  app.current_actor_kind() = 'customer'
  AND payment_session_id IN (
    SELECT id FROM payment_sessions
    WHERE customer_id = current_setting('app.current_customer_id', true)
  )
);

DROP POLICY IF EXISTS payment_escrow_controls_tenant_select ON payment_escrow_controls;
CREATE POLICY payment_escrow_controls_tenant_select ON payment_escrow_controls
FOR SELECT
USING (
  app.current_actor_kind() = 'tenant'
  AND tenant_id = app.current_tenant_id()
);

DROP POLICY IF EXISTS payment_escrow_controls_platform_select ON payment_escrow_controls;
CREATE POLICY payment_escrow_controls_platform_select ON payment_escrow_controls
FOR SELECT
USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS payment_escrow_controls_system_all ON payment_escrow_controls;
CREATE POLICY payment_escrow_controls_system_all ON payment_escrow_controls
FOR ALL
USING (app.current_actor_kind() = 'system')
WITH CHECK (app.current_actor_kind() = 'system');

REVOKE ALL ON FUNCTION app.guard_payment_session_update() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.guard_payment_session_split_update() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.guard_payment_session_order_update() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.guard_payment_escrow_update() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.guard_payment_session_order_insert() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.guard_payment_session_split_insert() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.guard_payment_session_split_set_integrity() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.guard_payment_escrow_insert() FROM PUBLIC;
