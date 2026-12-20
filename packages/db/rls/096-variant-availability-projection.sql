-- RLS-96: Cross-actor sellable availability projection
-- Inventory rows are tenant-owned operational state. Public actors browsing
-- the catalog have no inventory access, yet sellable availability must be
-- inventory-authoritative on every surface. This mediated security-definer
-- projection exposes exactly one narrow fact per variant: whether a tracked
-- inventory row exists, whether it is active and sellable, and its available
-- quantity. It never exposes on-hand, reserved, allocated, cost, location,
-- or movement detail, and it is the only cross-actor inventory read path.
-- It is not a general RLS bypass: callers cannot filter, join, or pivot
-- beyond the projection.

CREATE OR REPLACE FUNCTION app.variant_sellable_availability(p_tenant_id TEXT, p_variant_ids TEXT[])
RETURNS TABLE(catalog_variant_id TEXT, is_active BOOLEAN, is_sellable BOOLEAN, available_quantity INTEGER)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    ii.catalog_variant_id,
    ii.is_active,
    ii.is_sellable,
    GREATEST(ii.on_hand_quantity - ii.reserved_quantity - ii.allocated_quantity, 0)::INTEGER
  FROM inventory_items ii
  WHERE ii.tenant_id = p_tenant_id
    AND ii.catalog_variant_id = ANY(p_variant_ids);
$$;

REVOKE ALL ON FUNCTION app.variant_sellable_availability(TEXT, TEXT[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.variant_sellable_availability(TEXT, TEXT[]) TO spareparts_app;
