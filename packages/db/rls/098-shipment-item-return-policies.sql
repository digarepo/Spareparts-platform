-- RLS-98: Shipment item return receipt isolation
-- Blueprints: Domain AJ (Shipment), Domain AL (Returns)
--
-- Return receipts are append-only declarations of the physical outcome of
-- goods on a failed shipment. Tenants record and read them inside their own
-- scope, platform actors observe across tenants, and customer visibility is
-- intentionally absent: return disposition is merchant logistics evidence,
-- not customer-facing tracking data.

ALTER TABLE shipment_item_returns ENABLE ROW LEVEL SECURITY;
ALTER TABLE shipment_item_returns FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT ON shipment_item_returns TO spareparts_app;

-- ---------------------------------------------------------------------------
-- Insert guard: tenant consistency and parent-shipment custody state
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.guard_shipment_item_return_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  item_tenant_id TEXT;
  shipment_status TEXT;
  reached_carrier BOOLEAN;
BEGIN
  SELECT s.tenant_id, sh.status INTO item_tenant_id, shipment_status
  FROM shipment_items s
  JOIN shipments sh ON sh.id = s.shipment_id
  WHERE s.id = NEW.shipment_item_id;

  IF item_tenant_id IS NULL THEN
    RAISE EXCEPTION 'shipment item return parent does not exist';
  END IF;
  IF item_tenant_id IS DISTINCT FROM NEW.tenant_id THEN
    RAISE EXCEPTION 'shipment item return tenant does not match its shipment';
  END IF;
  IF shipment_status <> 'failed' THEN
    RAISE EXCEPTION 'returns can only be recorded on failed shipments';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM shipment_status_history h
    WHERE h.shipment_id IN (
      SELECT shipment_id FROM shipment_items WHERE id = NEW.shipment_item_id
    )
    AND h.to_status = 'handed_to_carrier'
  ) INTO reached_carrier;
  IF NOT reached_carrier THEN
    RAISE EXCEPTION 'returns require the shipment to have reached carrier custody';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS shipment_item_returns_guard_insert ON shipment_item_returns;
CREATE TRIGGER shipment_item_returns_guard_insert
BEFORE INSERT ON shipment_item_returns
FOR EACH ROW EXECUTE FUNCTION app.guard_shipment_item_return_insert();

DROP TRIGGER IF EXISTS shipment_item_returns_append_only ON shipment_item_returns;
CREATE TRIGGER shipment_item_returns_append_only
BEFORE UPDATE OR DELETE ON shipment_item_returns
FOR EACH ROW EXECUTE FUNCTION app.reject_logistics_mutation();

REVOKE ALL ON FUNCTION app.guard_shipment_item_return_insert() FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- Policies: tenant operations, platform observability, system control
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS shipment_item_returns_tenant_all ON shipment_item_returns;
CREATE POLICY shipment_item_returns_tenant_all ON shipment_item_returns
FOR ALL
USING (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id())
WITH CHECK (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id());

DROP POLICY IF EXISTS shipment_item_returns_platform_select ON shipment_item_returns;
CREATE POLICY shipment_item_returns_platform_select ON shipment_item_returns
FOR SELECT USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS shipment_item_returns_system_all ON shipment_item_returns;
CREATE POLICY shipment_item_returns_system_all ON shipment_item_returns
FOR ALL
USING (app.current_actor_kind() = 'system')
WITH CHECK (app.current_actor_kind() = 'system');
