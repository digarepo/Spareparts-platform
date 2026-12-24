-- RLS-100: Physical inventory sale and stock-count evidence
-- Blueprint: LeMekina Release 1 P02
--
-- Physical sales remain inventory movements under the existing stock_movements
-- tenant policies. This file adds database guards for their append-only retry
-- and reversal evidence, plus least-privilege access to physical stock counts.

ALTER TABLE inventory_stock_counts ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory_stock_counts FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT ON inventory_stock_counts TO spareparts_app;

-- ---------------------------------------------------------------------------
-- Stock-count evidence: insert consistency, no mutation, tenant isolation
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.guard_inventory_stock_count_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  inventory_tenant_id TEXT;
  inventory_catalog_variant_id TEXT;
  inventory_on_hand_quantity INTEGER;
  inventory_reserved_quantity INTEGER;
  inventory_allocated_quantity INTEGER;
BEGIN
  SELECT tenant_id, catalog_variant_id, on_hand_quantity, reserved_quantity, allocated_quantity
  INTO inventory_tenant_id,
    inventory_catalog_variant_id,
    inventory_on_hand_quantity,
    inventory_reserved_quantity,
    inventory_allocated_quantity
  FROM inventory_items
  WHERE id = NEW.inventory_id
  FOR UPDATE;

  IF inventory_tenant_id IS DISTINCT FROM NEW.tenant_id
     OR inventory_catalog_variant_id IS DISTINCT FROM NEW.catalog_variant_id THEN
    RAISE EXCEPTION 'stock count must belong to the same tenant and catalog variant as its inventory';
  END IF;
  IF NEW.system_on_hand_quantity IS DISTINCT FROM inventory_on_hand_quantity
     OR NEW.system_reserved_quantity IS DISTINCT FROM inventory_reserved_quantity
     OR NEW.system_allocated_quantity IS DISTINCT FROM inventory_allocated_quantity THEN
    RAISE EXCEPTION 'stock count system snapshot must match inventory state at insertion';
  END IF;
  IF app.current_actor_kind() IS DISTINCT FROM 'tenant'
     OR NEW.counted_by_account_id IS DISTINCT FROM nullif(current_setting('app.account_id', true), '') THEN
    RAISE EXCEPTION 'stock count actor evidence must match the authenticated tenant account';
  END IF;

  IF NEW.counted_quantity < 0
     OR NEW.system_on_hand_quantity < 0
     OR NEW.system_reserved_quantity < 0
     OR NEW.system_allocated_quantity < 0
     OR NEW.committed_shortfall < 0 THEN
    RAISE EXCEPTION 'stock count quantities cannot be negative';
  END IF;
  IF NEW.discrepancy IS DISTINCT FROM NEW.counted_quantity - NEW.system_on_hand_quantity THEN
    RAISE EXCEPTION 'stock count discrepancy must equal counted minus system on-hand quantity';
  END IF;
  IF NEW.committed_shortfall IS DISTINCT FROM GREATEST(
    NEW.system_reserved_quantity + NEW.system_allocated_quantity - NEW.counted_quantity,
    0
  ) THEN
    RAISE EXCEPTION 'stock count committed shortfall does not match committed stock';
  END IF;
  IF length(COALESCE(NEW.operation_id, '')) = 0
     OR length(COALESCE(NEW.request_fingerprint, '')) = 0
     OR length(COALESCE(NEW.counted_by_account_id, '')) = 0 THEN
    RAISE EXCEPTION 'stock count requires operation, fingerprint, and actor evidence';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS inventory_stock_counts_guard_insert ON inventory_stock_counts;
CREATE TRIGGER inventory_stock_counts_guard_insert
BEFORE INSERT ON inventory_stock_counts
FOR EACH ROW EXECUTE FUNCTION app.guard_inventory_stock_count_insert();

CREATE OR REPLACE FUNCTION app.reject_inventory_stock_count_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'stock count evidence is append-only; record a new count or compensating adjustment';
END;
$$;

DROP TRIGGER IF EXISTS inventory_stock_counts_append_only_update ON inventory_stock_counts;
CREATE TRIGGER inventory_stock_counts_append_only_update
BEFORE UPDATE ON inventory_stock_counts
FOR EACH ROW EXECUTE FUNCTION app.reject_inventory_stock_count_mutation();

DROP TRIGGER IF EXISTS inventory_stock_counts_append_only_delete ON inventory_stock_counts;
CREATE TRIGGER inventory_stock_counts_append_only_delete
BEFORE DELETE ON inventory_stock_counts
FOR EACH ROW EXECUTE FUNCTION app.reject_inventory_stock_count_mutation();

REVOKE ALL ON FUNCTION app.guard_inventory_stock_count_insert() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.reject_inventory_stock_count_mutation() FROM PUBLIC;

DROP POLICY IF EXISTS inventory_stock_counts_tenant_select ON inventory_stock_counts;
CREATE POLICY inventory_stock_counts_tenant_select ON inventory_stock_counts
FOR SELECT
USING (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id());

DROP POLICY IF EXISTS inventory_stock_counts_tenant_insert ON inventory_stock_counts;
CREATE POLICY inventory_stock_counts_tenant_insert ON inventory_stock_counts
FOR INSERT
WITH CHECK (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id());

DROP POLICY IF EXISTS inventory_stock_counts_platform_select ON inventory_stock_counts;
CREATE POLICY inventory_stock_counts_platform_select ON inventory_stock_counts
FOR SELECT USING (app.current_actor_kind() = 'platform');

-- ---------------------------------------------------------------------------
-- Physical stock movement evidence: validate shape and preserve append-only
-- correction linkage. Existing stock_movements RLS/privileges remain the
-- tenant/platform authorization boundary; these triggers protect the new
-- evidence columns without weakening existing movement types.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.guard_physical_stock_movement_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  reversal_target_tenant_id TEXT;
  reversal_target_inventory_id TEXT;
  reversal_target_reason_code TEXT;
  reversal_target_quantity INTEGER;
  reversal_target_catalog_variant_id TEXT;
  reversal_target_channel TEXT;
  inventory_tenant_id TEXT;
  inventory_catalog_variant_id TEXT;
BEGIN
  IF NEW.reason_code IN ('physical_sale', 'physical_sale_reversal') THEN
    SELECT tenant_id, catalog_variant_id
    INTO inventory_tenant_id, inventory_catalog_variant_id
    FROM inventory_items
    WHERE id = NEW.inventory_id;

    IF inventory_tenant_id IS DISTINCT FROM NEW.tenant_id
       OR inventory_catalog_variant_id IS DISTINCT FROM NEW.catalog_variant_id THEN
      RAISE EXCEPTION 'physical inventory movement must belong to the same tenant and catalog variant as its inventory';
    END IF;
    IF app.current_actor_kind() IS DISTINCT FROM 'tenant'
       OR NEW.initiated_by IS DISTINCT FROM nullif(current_setting('app.account_id', true), '') THEN
      RAISE EXCEPTION 'physical inventory movement actor evidence must match the authenticated tenant account';
    END IF;
  END IF;

  IF NEW.reason_code = 'physical_sale' THEN
    IF NEW.movement_type <> 'decrease'
       OR NEW.quantity <= 0
       OR length(COALESCE(NEW.operation_id, '')) = 0
       OR length(COALESCE(NEW.request_fingerprint, '')) = 0
       OR NEW.channel IS NULL
       OR NEW.catalog_variant_id IS NULL
       OR NEW.reversal_of_movement_id IS NOT NULL THEN
      RAISE EXCEPTION 'physical sale movement requires positive decrease quantity, operation, fingerprint, channel, variant, and no reversal link';
    END IF;
  ELSIF NEW.reason_code = 'physical_sale_reversal' THEN
    IF NEW.movement_type <> 'increase'
       OR NEW.quantity <= 0
       OR length(COALESCE(NEW.operation_id, '')) = 0
       OR length(COALESCE(NEW.request_fingerprint, '')) = 0
       OR NEW.catalog_variant_id IS NULL
       OR NEW.reversal_of_movement_id IS NULL THEN
      RAISE EXCEPTION 'physical sale reversal requires positive increase quantity, operation, fingerprint, variant, and reversal link';
    END IF;

    SELECT tenant_id, inventory_id, reason_code, quantity, catalog_variant_id, channel
    INTO reversal_target_tenant_id,
      reversal_target_inventory_id,
      reversal_target_reason_code,
      reversal_target_quantity,
      reversal_target_catalog_variant_id,
      reversal_target_channel
    FROM stock_movements
    WHERE id = NEW.reversal_of_movement_id;

    IF reversal_target_reason_code IS DISTINCT FROM 'physical_sale'
       OR reversal_target_tenant_id IS DISTINCT FROM NEW.tenant_id
       OR reversal_target_inventory_id IS DISTINCT FROM NEW.inventory_id THEN
      RAISE EXCEPTION 'physical sale reversal must link a physical sale in the same tenant and inventory';
    END IF;
    IF NEW.quantity IS DISTINCT FROM reversal_target_quantity
       OR NEW.catalog_variant_id IS DISTINCT FROM reversal_target_catalog_variant_id
       OR NEW.channel IS DISTINCT FROM reversal_target_channel THEN
      RAISE EXCEPTION 'physical sale reversal must exactly compensate the original sale';
    END IF;
  ELSE
    IF NEW.operation_id IS NOT NULL OR NEW.request_fingerprint IS NOT NULL THEN
      RAISE EXCEPTION 'operation retry evidence is reserved for physical sale movements';
    END IF;
    IF NEW.channel IS NOT NULL OR NEW.catalog_variant_id IS NOT NULL THEN
      RAISE EXCEPTION 'channel and direct variant evidence are reserved for physical sale movements';
    END IF;
    IF NEW.reversal_of_movement_id IS NOT NULL THEN
      RAISE EXCEPTION 'reversal linkage is reserved for physical sale reversal movements';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS stock_movements_guard_physical_insert ON stock_movements;
CREATE TRIGGER stock_movements_guard_physical_insert
BEFORE INSERT ON stock_movements
FOR EACH ROW EXECUTE FUNCTION app.guard_physical_stock_movement_insert();

CREATE OR REPLACE FUNCTION app.guard_physical_stock_movement_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.reason_code IN ('physical_sale', 'physical_sale_reversal')
     OR NEW.reason_code IN ('physical_sale', 'physical_sale_reversal')
     OR OLD.operation_id IS NOT NULL
     OR NEW.operation_id IS NOT NULL
     OR OLD.request_fingerprint IS NOT NULL
     OR NEW.request_fingerprint IS NOT NULL
     OR OLD.channel IS NOT NULL
     OR NEW.channel IS NOT NULL
     OR OLD.catalog_variant_id IS NOT NULL
     OR NEW.catalog_variant_id IS NOT NULL
     OR OLD.reversal_of_movement_id IS NOT NULL
     OR NEW.reversal_of_movement_id IS NOT NULL THEN
    RAISE EXCEPTION 'operation-bearing inventory movement evidence is immutable';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS stock_movements_guard_physical_update ON stock_movements;
CREATE TRIGGER stock_movements_guard_physical_update
BEFORE UPDATE ON stock_movements
FOR EACH ROW EXECUTE FUNCTION app.guard_physical_stock_movement_update();

CREATE OR REPLACE FUNCTION app.reject_physical_stock_movement_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.reason_code IN ('physical_sale', 'physical_sale_reversal')
     OR OLD.operation_id IS NOT NULL
     OR OLD.request_fingerprint IS NOT NULL
     OR OLD.channel IS NOT NULL
     OR OLD.catalog_variant_id IS NOT NULL
     OR OLD.reversal_of_movement_id IS NOT NULL THEN
    RAISE EXCEPTION 'physical inventory movement evidence is never deleted; corrections are compensating movements';
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS stock_movements_guard_physical_delete ON stock_movements;
CREATE TRIGGER stock_movements_guard_physical_delete
BEFORE DELETE ON stock_movements
FOR EACH ROW EXECUTE FUNCTION app.reject_physical_stock_movement_delete();

REVOKE ALL ON FUNCTION app.guard_physical_stock_movement_insert() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.guard_physical_stock_movement_update() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.reject_physical_stock_movement_delete() FROM PUBLIC;

-- Physical-sale operations are merchant back-office evidence. They are not
-- customer checkout evidence even when the customer otherwise has cart/order
-- intent for the same inventory row. Recreate the customer policies from RLS
-- 054 with that narrower boundary; ordinary checkout movements remain visible
-- under the original intent rule.
DROP POLICY IF EXISTS stock_movements_customer_insert ON stock_movements;
CREATE POLICY stock_movements_customer_insert ON stock_movements
FOR INSERT
WITH CHECK (
  app.current_actor_kind() = 'customer'
  AND app.customer_has_inventory_intent(tenant_id, inventory_id)
  AND reason_code IS DISTINCT FROM 'physical_sale'
  AND reason_code IS DISTINCT FROM 'physical_sale_reversal'
);

DROP POLICY IF EXISTS stock_movements_customer_select ON stock_movements;
CREATE POLICY stock_movements_customer_select ON stock_movements
FOR SELECT
USING (
  app.current_actor_kind() = 'customer'
  AND app.customer_has_inventory_intent(tenant_id, inventory_id)
  AND reason_code IS DISTINCT FROM 'physical_sale'
  AND reason_code IS DISTINCT FROM 'physical_sale_reversal'
);
