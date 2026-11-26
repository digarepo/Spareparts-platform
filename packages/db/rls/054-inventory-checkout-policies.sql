-- RLS-54: Inventory tenant isolation and customer checkout mediation
-- Inventory rows are tenant-owned operational state. Customers may touch
-- them only when the same variant is present in their own active cart or
-- resulting order; checkout writes remain application-mediated and atomic.

ALTER TABLE inventory_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory_items FORCE ROW LEVEL SECURITY;
ALTER TABLE inventory_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory_reservations FORCE ROW LEVEL SECURITY;
ALTER TABLE inventory_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory_allocations FORCE ROW LEVEL SECURITY;
ALTER TABLE stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_movements FORCE ROW LEVEL SECURITY;
ALTER TABLE inventory_audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory_audit_events FORCE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION app.customer_has_inventory_intent(p_tenant_id TEXT, p_inventory_id TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM inventory_items ii
    JOIN cart_items ci ON ci.catalog_variant_id = ii.catalog_variant_id
    JOIN carts c ON c.id = ci.cart_id
    WHERE ii.id = p_inventory_id
      AND ii.tenant_id = p_tenant_id
      AND c.customer_id = current_setting('app.current_customer_id', true)
  ) OR EXISTS (
    SELECT 1
    FROM inventory_items ii
    JOIN order_items oi ON oi.catalog_variant_id = ii.catalog_variant_id
    JOIN orders o ON o.id = oi.order_id
    WHERE ii.id = p_inventory_id
      AND ii.tenant_id = p_tenant_id
      AND o.customer_id = current_setting('app.current_customer_id', true)
  );
$$;

REVOKE ALL ON FUNCTION app.customer_has_inventory_intent(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.customer_has_inventory_intent(TEXT, TEXT) TO spareparts_app;

CREATE OR REPLACE FUNCTION app.customer_has_variant_intent(p_tenant_id TEXT, p_catalog_variant_id TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM cart_items ci
    JOIN carts c ON c.id = ci.cart_id
    WHERE ci.tenant_id = p_tenant_id
      AND ci.catalog_variant_id = p_catalog_variant_id
      AND c.customer_id = current_setting('app.current_customer_id', true)
  ) OR EXISTS (
    SELECT 1 FROM order_items oi
    JOIN orders o ON o.id = oi.order_id
    WHERE oi.tenant_id = p_tenant_id
      AND oi.catalog_variant_id = p_catalog_variant_id
      AND o.customer_id = current_setting('app.current_customer_id', true)
  );
$$;

REVOKE ALL ON FUNCTION app.customer_has_variant_intent(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.customer_has_variant_intent(TEXT, TEXT) TO spareparts_app;

-- inventory_items: tenants operate within their tenant; platform reads;
-- customers see/update only stock rows for variants in their own cart/order.
DROP POLICY IF EXISTS inventory_items_tenant_all ON inventory_items;
CREATE POLICY inventory_items_tenant_all ON inventory_items
FOR ALL
USING (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id())
WITH CHECK (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id());

DROP POLICY IF EXISTS inventory_items_platform_select ON inventory_items;
CREATE POLICY inventory_items_platform_select ON inventory_items
FOR SELECT USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS inventory_items_customer_select ON inventory_items;
CREATE POLICY inventory_items_customer_select ON inventory_items
FOR SELECT
USING (app.current_actor_kind() = 'customer' AND app.customer_has_variant_intent(tenant_id, catalog_variant_id));

DROP POLICY IF EXISTS inventory_items_customer_checkout_update ON inventory_items;
CREATE POLICY inventory_items_customer_checkout_update ON inventory_items
FOR UPDATE
USING (app.current_actor_kind() = 'customer' AND app.customer_has_variant_intent(tenant_id, catalog_variant_id))
WITH CHECK (app.current_actor_kind() = 'customer' AND app.customer_has_variant_intent(tenant_id, catalog_variant_id));

-- Reservations and movements follow the same customer-intent boundary;
-- tenants retain operational access within their tenant.
DROP POLICY IF EXISTS inventory_reservations_tenant_all ON inventory_reservations;
CREATE POLICY inventory_reservations_tenant_all ON inventory_reservations
FOR ALL
USING (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id())
WITH CHECK (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id());

DROP POLICY IF EXISTS inventory_reservations_platform_select ON inventory_reservations;
CREATE POLICY inventory_reservations_platform_select ON inventory_reservations
FOR SELECT USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS inventory_reservations_customer_select ON inventory_reservations;
CREATE POLICY inventory_reservations_customer_select ON inventory_reservations
FOR SELECT
USING (app.current_actor_kind() = 'customer' AND app.customer_has_inventory_intent(tenant_id, inventory_id));

DROP POLICY IF EXISTS inventory_reservations_customer_insert ON inventory_reservations;
CREATE POLICY inventory_reservations_customer_insert ON inventory_reservations
FOR INSERT
WITH CHECK (app.current_actor_kind() = 'customer' AND app.customer_has_inventory_intent(tenant_id, inventory_id));

DROP POLICY IF EXISTS inventory_reservations_customer_update ON inventory_reservations;
CREATE POLICY inventory_reservations_customer_update ON inventory_reservations
FOR UPDATE
USING (app.current_actor_kind() = 'customer' AND app.customer_has_inventory_intent(tenant_id, inventory_id))
WITH CHECK (app.current_actor_kind() = 'customer' AND app.customer_has_inventory_intent(tenant_id, inventory_id));

DROP POLICY IF EXISTS stock_movements_tenant_all ON stock_movements;
CREATE POLICY stock_movements_tenant_all ON stock_movements
FOR ALL
USING (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id())
WITH CHECK (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id());

DROP POLICY IF EXISTS stock_movements_platform_select ON stock_movements;
CREATE POLICY stock_movements_platform_select ON stock_movements
FOR SELECT USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS stock_movements_customer_insert ON stock_movements;
CREATE POLICY stock_movements_customer_insert ON stock_movements
FOR INSERT
WITH CHECK (app.current_actor_kind() = 'customer' AND app.customer_has_inventory_intent(tenant_id, inventory_id));

DROP POLICY IF EXISTS stock_movements_customer_select ON stock_movements;
CREATE POLICY stock_movements_customer_select ON stock_movements
FOR SELECT
USING (app.current_actor_kind() = 'customer' AND app.customer_has_inventory_intent(tenant_id, inventory_id));

-- Allocations are fulfillment operations, not customer checkout intent.
DROP POLICY IF EXISTS inventory_allocations_tenant_all ON inventory_allocations;
CREATE POLICY inventory_allocations_tenant_all ON inventory_allocations
FOR ALL
USING (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id())
WITH CHECK (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id());

DROP POLICY IF EXISTS inventory_allocations_platform_select ON inventory_allocations;
CREATE POLICY inventory_allocations_platform_select ON inventory_allocations
FOR SELECT USING (app.current_actor_kind() = 'platform');

-- Audit events are append-only operational evidence. The audit trigger and
-- tenant inventory administration may write them; tenant/platform actors may read them.
DROP POLICY IF EXISTS inventory_audit_events_tenant_insert ON inventory_audit_events;
CREATE POLICY inventory_audit_events_tenant_insert ON inventory_audit_events
FOR INSERT
WITH CHECK (
  (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id())
  OR (app.current_actor_kind() = 'customer' AND app.customer_has_inventory_intent(tenant_id, inventory_id))
);

DROP POLICY IF EXISTS inventory_audit_events_tenant_select ON inventory_audit_events;
CREATE POLICY inventory_audit_events_tenant_select ON inventory_audit_events
FOR SELECT
USING (
  (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id())
  OR app.current_actor_kind() = 'platform'
);
