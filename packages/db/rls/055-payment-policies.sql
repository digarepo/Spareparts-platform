-- RLS-55: Payment tenant/customer isolation and system-mediated writes
-- Blueprints: Domain Q (Payment Core Model), Domain R (Payment Authority),
--             Domain S (Payment-Order Integrity)
--
-- Customers and tenants receive narrowly scoped read access. All financial
-- writes are system-mediated after API/domain authority validation; neither
-- customers nor tenants can mutate core payment truth directly at SQL level.
-- Provider inbox rows are platform/system audit evidence only.

ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments FORCE ROW LEVEL SECURITY;
ALTER TABLE payment_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_attempts FORCE ROW LEVEL SECURITY;
ALTER TABLE payment_provider_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_provider_events FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON payments, payment_attempts, payment_provider_events TO spareparts_app;

-- ---------------------------------------------------------------------------
-- Reference immutability and lifecycle transition guards
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.guard_payment_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.order_id IS DISTINCT FROM OLD.order_id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
     OR NEW.currency IS DISTINCT FROM OLD.currency
     OR NEW.amount_minor IS DISTINCT FROM OLD.amount_minor THEN
    RAISE EXCEPTION 'payment obligation reference and amount are immutable';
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

DROP TRIGGER IF EXISTS payments_guard_update ON payments;
CREATE TRIGGER payments_guard_update
BEFORE UPDATE ON payments
FOR EACH ROW EXECUTE FUNCTION app.guard_payment_update();

CREATE OR REPLACE FUNCTION app.guard_payment_attempt_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.payment_id IS DISTINCT FROM OLD.payment_id
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR NEW.provider IS DISTINCT FROM OLD.provider THEN
    RAISE EXCEPTION 'payment attempt reference is immutable';
  END IF;

  IF OLD.provider_intent_id IS NOT NULL AND NEW.provider_intent_id IS DISTINCT FROM OLD.provider_intent_id THEN
    RAISE EXCEPTION 'provider intent reference cannot be reassigned';
  END IF;
  IF OLD.provider_payment_id IS NOT NULL AND NEW.provider_payment_id IS DISTINCT FROM OLD.provider_payment_id THEN
    RAISE EXCEPTION 'provider payment reference cannot be reassigned';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (OLD.status = 'initiated' AND NEW.status IN ('redirected', 'processing', 'failed', 'timeout')) OR
      (OLD.status = 'redirected' AND NEW.status IN ('processing', 'failed', 'timeout')) OR
      (OLD.status = 'processing' AND NEW.status IN ('completed', 'failed', 'timeout'))
    ) THEN
      RAISE EXCEPTION 'invalid payment attempt status transition: % -> %', OLD.status, NEW.status;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS payment_attempts_guard_update ON payment_attempts;
CREATE TRIGGER payment_attempts_guard_update
BEFORE UPDATE ON payment_attempts
FOR EACH ROW EXECUTE FUNCTION app.guard_payment_attempt_update();

REVOKE ALL ON FUNCTION app.guard_payment_update() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.guard_payment_attempt_update() FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- payments: customer/tenant/platform reads; system-mediated writes
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS payments_customer_select ON payments;
CREATE POLICY payments_customer_select ON payments
FOR SELECT
USING (
  app.current_actor_kind() = 'customer'
  AND customer_id = current_setting('app.current_customer_id', true)
);

DROP POLICY IF EXISTS payments_tenant_select ON payments;
CREATE POLICY payments_tenant_select ON payments
FOR SELECT
USING (
  app.current_actor_kind() = 'tenant'
  AND tenant_id = app.current_tenant_id()
);

DROP POLICY IF EXISTS payments_platform_select ON payments;
CREATE POLICY payments_platform_select ON payments
FOR SELECT
USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS payments_system_all ON payments;
CREATE POLICY payments_system_all ON payments
FOR ALL
USING (app.current_actor_kind() = 'system')
WITH CHECK (app.current_actor_kind() = 'system');

-- ---------------------------------------------------------------------------
-- payment_attempts: reads follow their parent payment scope
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS payment_attempts_customer_select ON payment_attempts;
CREATE POLICY payment_attempts_customer_select ON payment_attempts
FOR SELECT
USING (
  app.current_actor_kind() = 'customer'
  AND payment_id IN (
    SELECT id FROM payments
    WHERE customer_id = current_setting('app.current_customer_id', true)
  )
);

DROP POLICY IF EXISTS payment_attempts_tenant_select ON payment_attempts;
CREATE POLICY payment_attempts_tenant_select ON payment_attempts
FOR SELECT
USING (
  app.current_actor_kind() = 'tenant'
  AND payment_id IN (
    SELECT id FROM payments
    WHERE tenant_id = app.current_tenant_id()
  )
);

DROP POLICY IF EXISTS payment_attempts_platform_select ON payment_attempts;
CREATE POLICY payment_attempts_platform_select ON payment_attempts
FOR SELECT
USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS payment_attempts_system_all ON payment_attempts;
CREATE POLICY payment_attempts_system_all ON payment_attempts
FOR ALL
USING (app.current_actor_kind() = 'system')
WITH CHECK (app.current_actor_kind() = 'system');

-- ---------------------------------------------------------------------------
-- payment_provider_events: internal audit inbox; no customer/tenant access
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS payment_provider_events_platform_select ON payment_provider_events;
CREATE POLICY payment_provider_events_platform_select ON payment_provider_events
FOR SELECT
USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS payment_provider_events_system_all ON payment_provider_events;
CREATE POLICY payment_provider_events_system_all ON payment_provider_events
FOR ALL
USING (app.current_actor_kind() = 'system')
WITH CHECK (app.current_actor_kind() = 'system');

-- System actors must be able to validate an order obligation while creating
-- system-mediated payment rows. This is read-only and does not broaden any
-- customer, tenant, or platform access.
DROP POLICY IF EXISTS order_system_select ON orders;
CREATE POLICY order_system_select ON orders
FOR SELECT
USING (app.current_actor_kind() = 'system');

-- ---------------------------------------------------------------------------
-- Obligation and append-only inbox integrity
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.guard_payment_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  order_tenant_id TEXT;
  order_customer_id TEXT;
BEGIN
  SELECT tenant_id, customer_id INTO order_tenant_id, order_customer_id
  FROM orders
  WHERE id = NEW.order_id;

  IF order_tenant_id IS NULL THEN
    RAISE EXCEPTION 'payment order obligation does not exist';
  END IF;

  IF order_tenant_id IS DISTINCT FROM NEW.tenant_id
     OR order_customer_id IS DISTINCT FROM NEW.customer_id THEN
    RAISE EXCEPTION 'payment tenant/customer does not match its order obligation';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS payments_guard_insert ON payments;
CREATE TRIGGER payments_guard_insert
BEFORE INSERT ON payments
FOR EACH ROW EXECUTE FUNCTION app.guard_payment_insert();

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
     OR NEW.payment_attempt_id IS DISTINCT FROM OLD.payment_attempt_id THEN
    RAISE EXCEPTION 'provider event audit evidence is immutable';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS payment_provider_events_guard_update ON payment_provider_events;
CREATE TRIGGER payment_provider_events_guard_update
BEFORE UPDATE ON payment_provider_events
FOR EACH ROW EXECUTE FUNCTION app.guard_payment_provider_event_update();

REVOKE ALL ON FUNCTION app.guard_payment_insert() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.guard_payment_provider_event_update() FROM PUBLIC;
