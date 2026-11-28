-- RLS-61: In-store pickup and buyer receipt confirmation isolation
-- Blueprints: Domain AI/AJ/AK (Fulfillment/Shipment/Tracking), Domain R (Escrow)
--
-- Fulfillment method is immutable operational truth. Carrier shipments exist
-- only for carrier_delivery fulfillments. Buyer receipt confirmation is an
-- immutable customer-owned signal; it is evidence for platform escrow policy,
-- never direct tenant control over funds.

ALTER TABLE buyer_receipt_confirmations ENABLE ROW LEVEL SECURITY;
ALTER TABLE buyer_receipt_confirmations FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT ON buyer_receipt_confirmations TO spareparts_app;

-- ---------------------------------------------------------------------------
-- Method-aware fulfillment guards (replace the Phase 7 carrier-only versions)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.guard_fulfillment_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  order_tenant_id TEXT;
BEGIN
  SELECT tenant_id INTO order_tenant_id FROM orders WHERE id = NEW.order_id;
  IF order_tenant_id IS NULL THEN
    RAISE EXCEPTION 'fulfillment order does not exist';
  END IF;
  IF order_tenant_id IS DISTINCT FROM NEW.tenant_id THEN
    RAISE EXCEPTION 'fulfillment tenant does not match its order';
  END IF;
  IF NEW.fulfillment_method NOT IN ('carrier_delivery', 'in_store_pickup') THEN
    RAISE EXCEPTION 'unknown fulfillment method: %', NEW.fulfillment_method;
  END IF;
  IF NEW.status <> 'created' THEN
    RAISE EXCEPTION 'new fulfillment must start in created status';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION app.guard_fulfillment_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.order_id IS DISTINCT FROM OLD.order_id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.fulfillment_method IS DISTINCT FROM OLD.fulfillment_method THEN
    RAISE EXCEPTION 'fulfillment order, tenant, and method references are immutable';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (OLD.status = 'created' AND NEW.status IN ('processing', 'cancelled')) OR
      (OLD.status = 'processing' AND NEW.status IN ('packed', 'cancelled')) OR
      (
        OLD.fulfillment_method = 'carrier_delivery'
        AND OLD.status = 'packed'
        AND NEW.status IN ('dispatched', 'cancelled')
      ) OR
      (
        OLD.fulfillment_method = 'carrier_delivery'
        AND OLD.status = 'dispatched'
        AND NEW.status = 'completed'
      ) OR
      (
        OLD.fulfillment_method = 'in_store_pickup'
        AND OLD.status = 'packed'
        AND NEW.status IN ('ready_for_pickup', 'cancelled')
      ) OR
      (
        OLD.fulfillment_method = 'in_store_pickup'
        AND OLD.status = 'ready_for_pickup'
        AND NEW.status IN ('completed', 'cancelled')
      )
    ) THEN
      RAISE EXCEPTION 'invalid fulfillment status transition: % -> %', OLD.status, NEW.status;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION app.guard_shipment_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  fulfillment_tenant_id TEXT;
  v_fulfillment_method TEXT;
BEGIN
  SELECT tenant_id, fulfillment_method INTO fulfillment_tenant_id, v_fulfillment_method
  FROM fulfillments WHERE id = NEW.fulfillment_id;
  IF fulfillment_tenant_id IS NULL THEN
    RAISE EXCEPTION 'shipment fulfillment does not exist';
  END IF;
  IF fulfillment_tenant_id IS DISTINCT FROM NEW.tenant_id THEN
    RAISE EXCEPTION 'shipment tenant does not match its fulfillment';
  END IF;
  IF v_fulfillment_method <> 'carrier_delivery' THEN
    RAISE EXCEPTION 'shipments cannot be created for in-store pickup fulfillments';
  END IF;
  IF NEW.status <> 'created' THEN
    RAISE EXCEPTION 'new shipment must start in created status';
  END IF;
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- Buyer receipt confirmation integrity
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.guard_buyer_receipt_confirmation_insert()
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
    RAISE EXCEPTION 'buyer receipt confirmation order does not exist';
  END IF;
  IF order_tenant_id IS DISTINCT FROM NEW.tenant_id
     OR order_customer_id IS DISTINCT FROM NEW.customer_id THEN
    RAISE EXCEPTION 'buyer receipt confirmation does not match its order ownership';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS buyer_receipt_confirmations_guard_insert ON buyer_receipt_confirmations;
CREATE TRIGGER buyer_receipt_confirmations_guard_insert
BEFORE INSERT ON buyer_receipt_confirmations
FOR EACH ROW EXECUTE FUNCTION app.guard_buyer_receipt_confirmation_insert();

DROP TRIGGER IF EXISTS buyer_receipt_confirmations_immutable ON buyer_receipt_confirmations;
CREATE TRIGGER buyer_receipt_confirmations_immutable
BEFORE UPDATE OR DELETE ON buyer_receipt_confirmations
FOR EACH ROW EXECUTE FUNCTION app.reject_logistics_mutation();


-- System-mediated receipt evaluation must read immutable order-line truth even
-- though order lines are normally customer/tenant scoped.
DROP POLICY IF EXISTS order_item_system_select ON order_items;
CREATE POLICY order_item_system_select ON order_items
FOR SELECT
USING (app.current_actor_kind() = 'system');

-- ---------------------------------------------------------------------------
-- Buyer receipt confirmation policies
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS buyer_receipt_confirmations_customer_insert ON buyer_receipt_confirmations;
CREATE POLICY buyer_receipt_confirmations_customer_insert ON buyer_receipt_confirmations
FOR INSERT
WITH CHECK (
  app.current_actor_kind() = 'customer'
  AND customer_id = current_setting('app.current_customer_id', true)
);

DROP POLICY IF EXISTS buyer_receipt_confirmations_customer_select ON buyer_receipt_confirmations;
CREATE POLICY buyer_receipt_confirmations_customer_select ON buyer_receipt_confirmations
FOR SELECT
USING (
  app.current_actor_kind() = 'customer'
  AND customer_id = current_setting('app.current_customer_id', true)
);

DROP POLICY IF EXISTS buyer_receipt_confirmations_tenant_select ON buyer_receipt_confirmations;
CREATE POLICY buyer_receipt_confirmations_tenant_select ON buyer_receipt_confirmations
FOR SELECT
USING (
  app.current_actor_kind() = 'tenant'
  AND tenant_id = app.current_tenant_id()
);

DROP POLICY IF EXISTS buyer_receipt_confirmations_platform_select ON buyer_receipt_confirmations;
CREATE POLICY buyer_receipt_confirmations_platform_select ON buyer_receipt_confirmations
FOR SELECT
USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS buyer_receipt_confirmations_system_all ON buyer_receipt_confirmations;
CREATE POLICY buyer_receipt_confirmations_system_all ON buyer_receipt_confirmations
FOR ALL
USING (app.current_actor_kind() = 'system')
WITH CHECK (app.current_actor_kind() = 'system');

REVOKE ALL ON FUNCTION app.guard_buyer_receipt_confirmation_insert() FROM PUBLIC;
