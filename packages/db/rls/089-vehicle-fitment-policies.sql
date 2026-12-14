-- RLS-89: Vehicle fitment and compatibility policies (Domain AO)
--
-- Access patterns:
--   - vehicles: shared platform reference data. Platform actors govern
--     (full access); tenant, customer, and public actors read because every
--     surface that interprets fitment needs the definitions. No other actor
--     may write: reference data is never tenant-owned.
--   - part_numbers: merchant-asserted rows isolated per tenancy, following
--     the catalog posture. Public reads only for published products.
--   - fitment_edges: same tenant isolation. Public reads only for published
--     products because compatibility of invisible products is not public
--     information. Platform actors read for governance.
--   - customer_vehicles: customer-owner rows following the 087 profile
--     pattern. Convenience state, not evidence, so physical DELETE is
--     granted to the owner. Tenant/platform actors receive no row access.
--
-- Edge truth rules (exclusion precedence, subrange containment) are service
-- responsibilities layered above this row isolation boundary.

BEGIN;

ALTER TABLE "vehicles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "vehicles" FORCE ROW LEVEL SECURITY;
ALTER TABLE "part_numbers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "part_numbers" FORCE ROW LEVEL SECURITY;
ALTER TABLE "fitment_edges" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "fitment_edges" FORCE ROW LEVEL SECURITY;
ALTER TABLE "customer_vehicles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "customer_vehicles" FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON "vehicles" TO spareparts_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "part_numbers" TO spareparts_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "fitment_edges" TO spareparts_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "customer_vehicles" TO spareparts_app;

-- vehicles: platform governance
DROP POLICY IF EXISTS vehicles_platform_all ON "vehicles";
CREATE POLICY vehicles_platform_all ON "vehicles"
FOR ALL
USING (app.current_actor_kind() = 'platform')
WITH CHECK (app.current_actor_kind() = 'platform');

-- vehicles: reference reads for every actor that interprets fitment
DROP POLICY IF EXISTS vehicles_reference_select ON "vehicles";
CREATE POLICY vehicles_reference_select ON "vehicles"
FOR SELECT
USING (app.current_actor_kind() IN ('tenant', 'customer', 'public', 'anonymous'));

-- part_numbers: tenant isolation
DROP POLICY IF EXISTS part_numbers_tenant_select ON "part_numbers";
CREATE POLICY part_numbers_tenant_select ON "part_numbers"
FOR SELECT
USING (
  app.current_actor_kind() = 'tenant'
  AND tenant_id = app.current_tenant_id()
);

DROP POLICY IF EXISTS part_numbers_tenant_insert ON "part_numbers";
CREATE POLICY part_numbers_tenant_insert ON "part_numbers"
FOR INSERT
WITH CHECK (
  app.current_actor_kind() = 'tenant'
  AND tenant_id = app.current_tenant_id()
);

DROP POLICY IF EXISTS part_numbers_tenant_update ON "part_numbers";
CREATE POLICY part_numbers_tenant_update ON "part_numbers"
FOR UPDATE
USING (
  app.current_actor_kind() = 'tenant'
  AND tenant_id = app.current_tenant_id()
)
WITH CHECK (
  app.current_actor_kind() = 'tenant'
  AND tenant_id = app.current_tenant_id()
);

DROP POLICY IF EXISTS part_numbers_tenant_delete ON "part_numbers";
CREATE POLICY part_numbers_tenant_delete ON "part_numbers"
FOR DELETE
USING (
  app.current_actor_kind() = 'tenant'
  AND tenant_id = app.current_tenant_id()
);

DROP POLICY IF EXISTS part_numbers_platform_select ON "part_numbers";
CREATE POLICY part_numbers_platform_select ON "part_numbers"
FOR SELECT
USING (app.current_actor_kind() = 'platform');

-- Public/customer reads only for published products, mirroring the catalog
-- visibility posture: invisible products expose no compatibility evidence.
DROP POLICY IF EXISTS part_numbers_published_select ON "part_numbers";
CREATE POLICY part_numbers_published_select ON "part_numbers"
FOR SELECT
USING (
  app.current_actor_kind() IN ('public', 'customer', 'anonymous')
  AND EXISTS (
    SELECT 1 FROM "Product"
    WHERE "Product"."id" = "part_numbers"."product_id"
    AND "Product"."status" = 'published'
  )
);

-- fitment_edges: tenant isolation
DROP POLICY IF EXISTS fitment_edges_tenant_select ON "fitment_edges";
CREATE POLICY fitment_edges_tenant_select ON "fitment_edges"
FOR SELECT
USING (
  app.current_actor_kind() = 'tenant'
  AND tenant_id = app.current_tenant_id()
);

DROP POLICY IF EXISTS fitment_edges_tenant_insert ON "fitment_edges";
CREATE POLICY fitment_edges_tenant_insert ON "fitment_edges"
FOR INSERT
WITH CHECK (
  app.current_actor_kind() = 'tenant'
  AND tenant_id = app.current_tenant_id()
);

DROP POLICY IF EXISTS fitment_edges_tenant_update ON "fitment_edges";
CREATE POLICY fitment_edges_tenant_update ON "fitment_edges"
FOR UPDATE
USING (
  app.current_actor_kind() = 'tenant'
  AND tenant_id = app.current_tenant_id()
)
WITH CHECK (
  app.current_actor_kind() = 'tenant'
  AND tenant_id = app.current_tenant_id()
);

DROP POLICY IF EXISTS fitment_edges_tenant_delete ON "fitment_edges";
CREATE POLICY fitment_edges_tenant_delete ON "fitment_edges"
FOR DELETE
USING (
  app.current_actor_kind() = 'tenant'
  AND tenant_id = app.current_tenant_id()
);

DROP POLICY IF EXISTS fitment_edges_platform_select ON "fitment_edges";
CREATE POLICY fitment_edges_platform_select ON "fitment_edges"
FOR SELECT
USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS fitment_edges_published_select ON "fitment_edges";
CREATE POLICY fitment_edges_published_select ON "fitment_edges"
FOR SELECT
USING (
  app.current_actor_kind() IN ('public', 'customer', 'anonymous')
  AND EXISTS (
    SELECT 1 FROM "Product"
    WHERE "Product"."id" = "fitment_edges"."product_id"
    AND "Product"."status" = 'published'
  )
);

-- customer_vehicles: owner-only convenience state, mirroring the 087
-- customer profile pattern. Both settings must agree so client-supplied
-- account ids have no effect.
DROP POLICY IF EXISTS customer_vehicles_owner_select ON "customer_vehicles";
CREATE POLICY customer_vehicles_owner_select ON "customer_vehicles"
FOR SELECT
USING (
  app.current_actor_kind() = 'customer'
  AND account_id = nullif(current_setting('app.account_id', true), '')
  AND account_id = nullif(current_setting('app.current_customer_id', true), '')
);

DROP POLICY IF EXISTS customer_vehicles_owner_insert ON "customer_vehicles";
CREATE POLICY customer_vehicles_owner_insert ON "customer_vehicles"
FOR INSERT
WITH CHECK (
  app.current_actor_kind() = 'customer'
  AND account_id = nullif(current_setting('app.account_id', true), '')
  AND account_id = nullif(current_setting('app.current_customer_id', true), '')
);

DROP POLICY IF EXISTS customer_vehicles_owner_update ON "customer_vehicles";
CREATE POLICY customer_vehicles_owner_update ON "customer_vehicles"
FOR UPDATE
USING (
  app.current_actor_kind() = 'customer'
  AND account_id = nullif(current_setting('app.account_id', true), '')
  AND account_id = nullif(current_setting('app.current_customer_id', true), '')
)
WITH CHECK (
  app.current_actor_kind() = 'customer'
  AND account_id = nullif(current_setting('app.account_id', true), '')
  AND account_id = nullif(current_setting('app.current_customer_id', true), '')
);

DROP POLICY IF EXISTS customer_vehicles_owner_delete ON "customer_vehicles";
CREATE POLICY customer_vehicles_owner_delete ON "customer_vehicles"
FOR DELETE
USING (
  app.current_actor_kind() = 'customer'
  AND account_id = nullif(current_setting('app.account_id', true), '')
  AND account_id = nullif(current_setting('app.current_customer_id', true), '')
);

COMMIT;
