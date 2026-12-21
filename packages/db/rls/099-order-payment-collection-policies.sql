-- RLS-99: Cash-on-delivery collection record isolation
-- Blueprints: Domain Q (Payment Core), Domain S (Payment-Order Integrity)
--
-- Collection records are merchant financial evidence for cash received from
-- the customer. Tenants record and reverse inside their own scope, customers
-- see the collection state of their own orders, platform actors observe
-- across tenants, and system access exists for controlled internal tasks.

ALTER TABLE order_payment_collections ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_payment_collections FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON order_payment_collections TO spareparts_app;

-- ---------------------------------------------------------------------------
-- Insert guard: obligation consistency and initial-state restriction
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.guard_order_payment_collection_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  order_tenant_id TEXT;
  order_customer_id TEXT;
BEGIN
  SELECT tenant_id, customer_id INTO order_tenant_id, order_customer_id
  FROM orders WHERE id = NEW.order_id;

  IF order_tenant_id IS NULL THEN
    RAISE EXCEPTION 'collection order does not exist';
  END IF;
  IF order_tenant_id IS DISTINCT FROM NEW.tenant_id
     OR order_customer_id IS DISTINCT FROM NEW.customer_id THEN
    RAISE EXCEPTION 'collection does not match its order obligation';
  END IF;
  IF NEW.status <> 'recorded' THEN
    RAISE EXCEPTION 'new collection must start in recorded status';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS order_payment_collections_guard_insert ON order_payment_collections;
CREATE TRIGGER order_payment_collections_guard_insert
BEFORE INSERT ON order_payment_collections
FOR EACH ROW EXECUTE FUNCTION app.guard_order_payment_collection_insert();

CREATE OR REPLACE FUNCTION app.guard_order_payment_collection_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.order_id IS DISTINCT FROM OLD.order_id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
     OR NEW.currency IS DISTINCT FROM OLD.currency
     OR NEW.expected_amount_minor IS DISTINCT FROM OLD.expected_amount_minor
     OR NEW.collected_amount_minor IS DISTINCT FROM OLD.collected_amount_minor
     OR NEW.collected_at IS DISTINCT FROM OLD.collected_at
     OR NEW.receipt_reference IS DISTINCT FROM OLD.receipt_reference
     OR NEW.recorded_by_account_id IS DISTINCT FROM OLD.recorded_by_account_id THEN
    RAISE EXCEPTION 'collection references and recorded evidence are immutable';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (OLD.status = 'recorded' AND NEW.status = 'reversed') THEN
      RAISE EXCEPTION 'invalid collection status transition: % -> %', OLD.status, NEW.status;
    END IF;
    IF NEW.reversed_at IS NULL OR NEW.reversal_reason IS NULL THEN
      RAISE EXCEPTION 'reversal requires an explicit timestamp and reason';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS order_payment_collections_guard_update ON order_payment_collections;
CREATE TRIGGER order_payment_collections_guard_update
BEFORE UPDATE ON order_payment_collections
FOR EACH ROW EXECUTE FUNCTION app.guard_order_payment_collection_update();

CREATE OR REPLACE FUNCTION app.reject_order_payment_collection_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'collection records are never deleted; corrections are reversals';
END;
$$;

DROP TRIGGER IF EXISTS order_payment_collections_append_only ON order_payment_collections;
CREATE TRIGGER order_payment_collections_append_only
BEFORE DELETE ON order_payment_collections
FOR EACH ROW EXECUTE FUNCTION app.reject_order_payment_collection_delete();

REVOKE ALL ON FUNCTION app.guard_order_payment_collection_insert() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.guard_order_payment_collection_update() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.reject_order_payment_collection_delete() FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- Policies: tenant operations, customer own-order visibility, platform
-- observability, system control
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS order_payment_collections_tenant_all ON order_payment_collections;
CREATE POLICY order_payment_collections_tenant_all ON order_payment_collections
FOR ALL
USING (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id())
WITH CHECK (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id());

DROP POLICY IF EXISTS order_payment_collections_customer_select ON order_payment_collections;
CREATE POLICY order_payment_collections_customer_select ON order_payment_collections
FOR SELECT
USING (
  app.current_actor_kind() = 'customer'
  AND customer_id = current_setting('app.current_customer_id', true)
);

DROP POLICY IF EXISTS order_payment_collections_platform_select ON order_payment_collections;
CREATE POLICY order_payment_collections_platform_select ON order_payment_collections
FOR SELECT USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS order_payment_collections_system_all ON order_payment_collections;
CREATE POLICY order_payment_collections_system_all ON order_payment_collections
FOR ALL
USING (app.current_actor_kind() = 'system')
WITH CHECK (app.current_actor_kind() = 'system');
