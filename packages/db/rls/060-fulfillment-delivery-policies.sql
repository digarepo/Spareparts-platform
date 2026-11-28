-- RLS-60: Fulfillment, shipment, tracking, and delivery isolation
-- Blueprints: Domain AI (Fulfillment), Domain AJ (Shipment), Domain AK (Tracking)
--
-- Tenants operate logistics only inside their own tenant scope. Customers receive
-- read-only tracking/delivery visibility derived from order ownership. Platform
-- actors observe across tenants but do not perform tenant operations. System
-- access exists for controlled internal automation and future carrier adapters.

ALTER TABLE fulfillments ENABLE ROW LEVEL SECURITY;
ALTER TABLE fulfillments FORCE ROW LEVEL SECURITY;
ALTER TABLE fulfillment_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE fulfillment_items FORCE ROW LEVEL SECURITY;
ALTER TABLE fulfillment_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE fulfillment_status_history FORCE ROW LEVEL SECURITY;
ALTER TABLE shipments ENABLE ROW LEVEL SECURITY;
ALTER TABLE shipments FORCE ROW LEVEL SECURITY;
ALTER TABLE shipment_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE shipment_items FORCE ROW LEVEL SECURITY;
ALTER TABLE shipment_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE shipment_status_history FORCE ROW LEVEL SECURITY;
ALTER TABLE tracking_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE tracking_events FORCE ROW LEVEL SECURITY;
ALTER TABLE delivery_confirmations ENABLE ROW LEVEL SECURITY;
ALTER TABLE delivery_confirmations FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON fulfillments, shipments TO spareparts_app;
GRANT SELECT, INSERT ON fulfillment_items, fulfillment_status_history, shipment_items, shipment_status_history, tracking_events, delivery_confirmations TO spareparts_app;

-- ---------------------------------------------------------------------------
-- Narrow customer visibility helper
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.customer_can_access_shipment(p_shipment_id TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM shipments s
    JOIN fulfillments f ON f.id = s.fulfillment_id
    JOIN orders o ON o.id = f.order_id
    WHERE s.id = p_shipment_id
      AND o.customer_id = current_setting('app.current_customer_id', true)
  );
$$;

REVOKE ALL ON FUNCTION app.customer_can_access_shipment(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.customer_can_access_shipment(TEXT) TO spareparts_app;

-- ---------------------------------------------------------------------------
-- Lifecycle, reference, and composition guards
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
  IF NEW.status <> 'created' THEN
    RAISE EXCEPTION 'new fulfillment must start in created status';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS fulfillments_guard_insert ON fulfillments;
CREATE TRIGGER fulfillments_guard_insert
BEFORE INSERT ON fulfillments
FOR EACH ROW EXECUTE FUNCTION app.guard_fulfillment_insert();

CREATE OR REPLACE FUNCTION app.guard_fulfillment_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.order_id IS DISTINCT FROM OLD.order_id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
    RAISE EXCEPTION 'fulfillment order and tenant references are immutable';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (OLD.status = 'created' AND NEW.status IN ('processing', 'cancelled')) OR
      (OLD.status = 'processing' AND NEW.status IN ('packed', 'cancelled')) OR
      (OLD.status = 'packed' AND NEW.status IN ('dispatched', 'cancelled')) OR
      (OLD.status = 'dispatched' AND NEW.status = 'completed')
    ) THEN
      RAISE EXCEPTION 'invalid fulfillment status transition: % -> %', OLD.status, NEW.status;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS fulfillments_guard_update ON fulfillments;
CREATE TRIGGER fulfillments_guard_update
BEFORE UPDATE ON fulfillments
FOR EACH ROW EXECUTE FUNCTION app.guard_fulfillment_update();

CREATE OR REPLACE FUNCTION app.guard_fulfillment_item_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  fulfillment_order_id TEXT;
  fulfillment_tenant_id TEXT;
  line_order_id TEXT;
  line_tenant_id TEXT;
  line_quantity INTEGER;
  existing_quantity INTEGER;
BEGIN
  SELECT order_id, tenant_id INTO fulfillment_order_id, fulfillment_tenant_id
  FROM fulfillments WHERE id = NEW.fulfillment_id;

  IF fulfillment_order_id IS NULL THEN
    RAISE EXCEPTION 'fulfillment item parent does not exist';
  END IF;
  IF fulfillment_tenant_id IS DISTINCT FROM NEW.tenant_id THEN
    RAISE EXCEPTION 'fulfillment item tenant does not match its fulfillment';
  END IF;

  -- Serialize cumulative quantity checks for this immutable order line without
  -- requiring tenant UPDATE authority on order_items (SELECT FOR UPDATE would
  -- incorrectly engage update RLS policies).
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.order_item_id, 0));
  SELECT order_id, tenant_id, quantity INTO line_order_id, line_tenant_id, line_quantity
  FROM order_items WHERE id = NEW.order_item_id;

  IF line_order_id IS NULL THEN
    RAISE EXCEPTION 'fulfillment item order line does not exist';
  END IF;
  IF line_order_id IS DISTINCT FROM fulfillment_order_id
     OR line_tenant_id IS DISTINCT FROM NEW.tenant_id THEN
    RAISE EXCEPTION 'fulfillment item does not belong to the fulfillment order and tenant';
  END IF;

  SELECT COALESCE(SUM(fi.quantity), 0) INTO existing_quantity
  FROM fulfillment_items fi
  JOIN fulfillments f ON f.id = fi.fulfillment_id
  WHERE fi.order_item_id = NEW.order_item_id
    AND f.status <> 'cancelled';

  IF existing_quantity + NEW.quantity > line_quantity THEN
    RAISE EXCEPTION 'fulfilled quantity cannot exceed ordered quantity';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS fulfillment_items_guard_insert ON fulfillment_items;
CREATE TRIGGER fulfillment_items_guard_insert
BEFORE INSERT ON fulfillment_items
FOR EACH ROW EXECUTE FUNCTION app.guard_fulfillment_item_insert();

CREATE OR REPLACE FUNCTION app.guard_shipment_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  fulfillment_tenant_id TEXT;
BEGIN
  SELECT tenant_id INTO fulfillment_tenant_id FROM fulfillments WHERE id = NEW.fulfillment_id;
  IF fulfillment_tenant_id IS NULL THEN
    RAISE EXCEPTION 'shipment fulfillment does not exist';
  END IF;
  IF fulfillment_tenant_id IS DISTINCT FROM NEW.tenant_id THEN
    RAISE EXCEPTION 'shipment tenant does not match its fulfillment';
  END IF;
  IF NEW.status <> 'created' THEN
    RAISE EXCEPTION 'new shipment must start in created status';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS shipments_guard_insert ON shipments;
CREATE TRIGGER shipments_guard_insert
BEFORE INSERT ON shipments
FOR EACH ROW EXECUTE FUNCTION app.guard_shipment_insert();

CREATE OR REPLACE FUNCTION app.guard_shipment_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.fulfillment_id IS DISTINCT FROM OLD.fulfillment_id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.carrier IS DISTINCT FROM OLD.carrier THEN
    RAISE EXCEPTION 'shipment fulfillment, tenant, and carrier references are immutable';
  END IF;

  IF OLD.tracking_number IS NOT NULL AND NEW.tracking_number IS DISTINCT FROM OLD.tracking_number THEN
    RAISE EXCEPTION 'tracking number cannot be rewritten once assigned';
  END IF;
  IF OLD.shipping_service IS NOT NULL AND NEW.shipping_service IS DISTINCT FROM OLD.shipping_service THEN
    RAISE EXCEPTION 'shipping service cannot be rewritten once assigned';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (OLD.status = 'created' AND NEW.status IN ('handed_to_carrier', 'failed')) OR
      (OLD.status = 'handed_to_carrier' AND NEW.status IN ('in_transit', 'failed')) OR
      (OLD.status = 'in_transit' AND NEW.status IN ('out_for_delivery', 'failed')) OR
      (OLD.status = 'out_for_delivery' AND NEW.status IN ('delivered', 'failed'))
    ) THEN
      RAISE EXCEPTION 'invalid shipment status transition: % -> %', OLD.status, NEW.status;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS shipments_guard_update ON shipments;
CREATE TRIGGER shipments_guard_update
BEFORE UPDATE ON shipments
FOR EACH ROW EXECUTE FUNCTION app.guard_shipment_update();

CREATE OR REPLACE FUNCTION app.guard_shipment_item_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  shipment_fulfillment_id TEXT;
  shipment_tenant_id TEXT;
  item_fulfillment_id TEXT;
  item_tenant_id TEXT;
  item_quantity INTEGER;
  existing_quantity INTEGER;
BEGIN
  SELECT fulfillment_id, tenant_id INTO shipment_fulfillment_id, shipment_tenant_id
  FROM shipments WHERE id = NEW.shipment_id;

  IF shipment_fulfillment_id IS NULL THEN
    RAISE EXCEPTION 'shipment item parent does not exist';
  END IF;
  IF shipment_tenant_id IS DISTINCT FROM NEW.tenant_id THEN
    RAISE EXCEPTION 'shipment item tenant does not match its shipment';
  END IF;

  -- Serialize cumulative shipment quantity checks for this fulfillment item
  -- without requiring UPDATE authority on the append-only composition row.
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.fulfillment_item_id, 0));
  SELECT fulfillment_id, tenant_id, quantity INTO item_fulfillment_id, item_tenant_id, item_quantity
  FROM fulfillment_items WHERE id = NEW.fulfillment_item_id;

  IF item_fulfillment_id IS NULL THEN
    RAISE EXCEPTION 'shipment item fulfillment line does not exist';
  END IF;
  IF item_fulfillment_id IS DISTINCT FROM shipment_fulfillment_id
     OR item_tenant_id IS DISTINCT FROM NEW.tenant_id THEN
    RAISE EXCEPTION 'shipment item does not belong to the shipment fulfillment and tenant';
  END IF;

  SELECT COALESCE(SUM(si.quantity), 0) INTO existing_quantity
  FROM shipment_items si
  JOIN shipments s ON s.id = si.shipment_id
  WHERE si.fulfillment_item_id = NEW.fulfillment_item_id
    AND s.status <> 'failed';

  IF existing_quantity + NEW.quantity > item_quantity THEN
    RAISE EXCEPTION 'shipped quantity cannot exceed fulfilled quantity';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS shipment_items_guard_insert ON shipment_items;
CREATE TRIGGER shipment_items_guard_insert
BEFORE INSERT ON shipment_items
FOR EACH ROW EXECUTE FUNCTION app.guard_shipment_item_insert();

CREATE OR REPLACE FUNCTION app.guard_delivery_confirmation_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  shipment_status TEXT;
BEGIN
  SELECT status INTO shipment_status FROM shipments WHERE id = NEW.shipment_id;
  IF shipment_status IS NULL THEN
    RAISE EXCEPTION 'delivery confirmation shipment does not exist';
  END IF;
  IF shipment_status <> 'delivered' THEN
    RAISE EXCEPTION 'shipment must explicitly reach delivered status before confirmation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS delivery_confirmations_guard_insert ON delivery_confirmations;
CREATE TRIGGER delivery_confirmations_guard_insert
BEFORE INSERT ON delivery_confirmations
FOR EACH ROW EXECUTE FUNCTION app.guard_delivery_confirmation_insert();

CREATE OR REPLACE FUNCTION app.reject_logistics_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'logistics composition, history, tracking, and confirmation records are append-only';
END;
$$;

DROP TRIGGER IF EXISTS fulfillment_items_append_only ON fulfillment_items;
CREATE TRIGGER fulfillment_items_append_only
BEFORE UPDATE OR DELETE ON fulfillment_items
FOR EACH ROW EXECUTE FUNCTION app.reject_logistics_mutation();

DROP TRIGGER IF EXISTS fulfillment_status_history_append_only ON fulfillment_status_history;
CREATE TRIGGER fulfillment_status_history_append_only
BEFORE UPDATE OR DELETE ON fulfillment_status_history
FOR EACH ROW EXECUTE FUNCTION app.reject_logistics_mutation();

DROP TRIGGER IF EXISTS shipment_items_append_only ON shipment_items;
CREATE TRIGGER shipment_items_append_only
BEFORE UPDATE OR DELETE ON shipment_items
FOR EACH ROW EXECUTE FUNCTION app.reject_logistics_mutation();

DROP TRIGGER IF EXISTS shipment_status_history_append_only ON shipment_status_history;
CREATE TRIGGER shipment_status_history_append_only
BEFORE UPDATE OR DELETE ON shipment_status_history
FOR EACH ROW EXECUTE FUNCTION app.reject_logistics_mutation();

DROP TRIGGER IF EXISTS tracking_events_append_only ON tracking_events;
CREATE TRIGGER tracking_events_append_only
BEFORE UPDATE OR DELETE ON tracking_events
FOR EACH ROW EXECUTE FUNCTION app.reject_logistics_mutation();

DROP TRIGGER IF EXISTS delivery_confirmations_immutable ON delivery_confirmations;
CREATE TRIGGER delivery_confirmations_immutable
BEFORE UPDATE OR DELETE ON delivery_confirmations
FOR EACH ROW EXECUTE FUNCTION app.reject_logistics_mutation();

REVOKE ALL ON FUNCTION app.guard_fulfillment_insert() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.guard_fulfillment_update() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.guard_fulfillment_item_insert() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.guard_shipment_insert() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.guard_shipment_update() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.guard_shipment_item_insert() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.guard_delivery_confirmation_insert() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.reject_logistics_mutation() FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- Fulfillment policies: tenant operations, platform observability, system control
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS fulfillments_tenant_all ON fulfillments;
CREATE POLICY fulfillments_tenant_all ON fulfillments
FOR ALL
USING (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id())
WITH CHECK (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id());

DROP POLICY IF EXISTS fulfillments_platform_select ON fulfillments;
CREATE POLICY fulfillments_platform_select ON fulfillments
FOR SELECT USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS fulfillments_system_all ON fulfillments;
CREATE POLICY fulfillments_system_all ON fulfillments
FOR ALL
USING (app.current_actor_kind() = 'system')
WITH CHECK (app.current_actor_kind() = 'system');

DROP POLICY IF EXISTS fulfillment_items_tenant_all ON fulfillment_items;
CREATE POLICY fulfillment_items_tenant_all ON fulfillment_items
FOR ALL
USING (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id())
WITH CHECK (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id());

DROP POLICY IF EXISTS fulfillment_items_platform_select ON fulfillment_items;
CREATE POLICY fulfillment_items_platform_select ON fulfillment_items
FOR SELECT USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS fulfillment_items_system_all ON fulfillment_items;
CREATE POLICY fulfillment_items_system_all ON fulfillment_items
FOR ALL
USING (app.current_actor_kind() = 'system')
WITH CHECK (app.current_actor_kind() = 'system');

DROP POLICY IF EXISTS fulfillment_status_history_tenant_all ON fulfillment_status_history;
CREATE POLICY fulfillment_status_history_tenant_all ON fulfillment_status_history
FOR ALL
USING (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id())
WITH CHECK (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id());

DROP POLICY IF EXISTS fulfillment_status_history_platform_select ON fulfillment_status_history;
CREATE POLICY fulfillment_status_history_platform_select ON fulfillment_status_history
FOR SELECT USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS fulfillment_status_history_system_all ON fulfillment_status_history;
CREATE POLICY fulfillment_status_history_system_all ON fulfillment_status_history
FOR ALL
USING (app.current_actor_kind() = 'system')
WITH CHECK (app.current_actor_kind() = 'system');

-- ---------------------------------------------------------------------------
-- Shipment policies
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS shipments_tenant_all ON shipments;
CREATE POLICY shipments_tenant_all ON shipments
FOR ALL
USING (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id())
WITH CHECK (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id());

DROP POLICY IF EXISTS shipments_platform_select ON shipments;
CREATE POLICY shipments_platform_select ON shipments
FOR SELECT USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS shipments_system_all ON shipments;
CREATE POLICY shipments_system_all ON shipments
FOR ALL
USING (app.current_actor_kind() = 'system')
WITH CHECK (app.current_actor_kind() = 'system');

DROP POLICY IF EXISTS shipment_items_tenant_all ON shipment_items;
CREATE POLICY shipment_items_tenant_all ON shipment_items
FOR ALL
USING (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id())
WITH CHECK (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id());

DROP POLICY IF EXISTS shipment_items_platform_select ON shipment_items;
CREATE POLICY shipment_items_platform_select ON shipment_items
FOR SELECT USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS shipment_items_system_all ON shipment_items;
CREATE POLICY shipment_items_system_all ON shipment_items
FOR ALL
USING (app.current_actor_kind() = 'system')
WITH CHECK (app.current_actor_kind() = 'system');

DROP POLICY IF EXISTS shipment_status_history_tenant_all ON shipment_status_history;
CREATE POLICY shipment_status_history_tenant_all ON shipment_status_history
FOR ALL
USING (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id())
WITH CHECK (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id());

DROP POLICY IF EXISTS shipment_status_history_platform_select ON shipment_status_history;
CREATE POLICY shipment_status_history_platform_select ON shipment_status_history
FOR SELECT USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS shipment_status_history_system_all ON shipment_status_history;
CREATE POLICY shipment_status_history_system_all ON shipment_status_history
FOR ALL
USING (app.current_actor_kind() = 'system')
WITH CHECK (app.current_actor_kind() = 'system');

-- ---------------------------------------------------------------------------
-- Customer read-only tracking/delivery visibility
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS tracking_events_customer_select ON tracking_events;
CREATE POLICY tracking_events_customer_select ON tracking_events
FOR SELECT
USING (
  app.current_actor_kind() = 'customer'
  AND app.customer_can_access_shipment(shipment_id)
);

DROP POLICY IF EXISTS tracking_events_tenant_select ON tracking_events;
CREATE POLICY tracking_events_tenant_select ON tracking_events
FOR SELECT
USING (
  app.current_actor_kind() = 'tenant'
  AND shipment_id IN (SELECT id FROM shipments WHERE tenant_id = app.current_tenant_id())
);

DROP POLICY IF EXISTS tracking_events_tenant_insert ON tracking_events;
CREATE POLICY tracking_events_tenant_insert ON tracking_events
FOR INSERT
WITH CHECK (
  app.current_actor_kind() = 'tenant'
  AND shipment_id IN (SELECT id FROM shipments WHERE tenant_id = app.current_tenant_id())
);

DROP POLICY IF EXISTS tracking_events_platform_select ON tracking_events;
CREATE POLICY tracking_events_platform_select ON tracking_events
FOR SELECT USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS tracking_events_system_all ON tracking_events;
CREATE POLICY tracking_events_system_all ON tracking_events
FOR ALL
USING (app.current_actor_kind() = 'system')
WITH CHECK (app.current_actor_kind() = 'system');

DROP POLICY IF EXISTS delivery_confirmations_customer_select ON delivery_confirmations;
CREATE POLICY delivery_confirmations_customer_select ON delivery_confirmations
FOR SELECT
USING (
  app.current_actor_kind() = 'customer'
  AND app.customer_can_access_shipment(shipment_id)
);

DROP POLICY IF EXISTS delivery_confirmations_tenant_select ON delivery_confirmations;
CREATE POLICY delivery_confirmations_tenant_select ON delivery_confirmations
FOR SELECT
USING (
  app.current_actor_kind() = 'tenant'
  AND shipment_id IN (SELECT id FROM shipments WHERE tenant_id = app.current_tenant_id())
);

DROP POLICY IF EXISTS delivery_confirmations_tenant_insert ON delivery_confirmations;
CREATE POLICY delivery_confirmations_tenant_insert ON delivery_confirmations
FOR INSERT
WITH CHECK (
  app.current_actor_kind() = 'tenant'
  AND shipment_id IN (SELECT id FROM shipments WHERE tenant_id = app.current_tenant_id())
);

DROP POLICY IF EXISTS delivery_confirmations_platform_select ON delivery_confirmations;
CREATE POLICY delivery_confirmations_platform_select ON delivery_confirmations
FOR SELECT USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS delivery_confirmations_system_all ON delivery_confirmations;
CREATE POLICY delivery_confirmations_system_all ON delivery_confirmations
FOR ALL
USING (app.current_actor_kind() = 'system')
WITH CHECK (app.current_actor_kind() = 'system');
