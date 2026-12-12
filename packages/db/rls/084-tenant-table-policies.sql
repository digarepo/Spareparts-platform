-- RLS-84: Tenant table row-level security
--
-- Access patterns audited across the API surface:
--   - tenant actors: read/update exactly their own row (settings, staff,
--     audit surfaces) scoped by app.current_tenant_id()
--   - platform actors: full read/write for governance (tenant-admin)
--   - customer actors: read active tenant display data for cart/checkout
--     merchant grouping (carts.service reads id+name only)
--   - public actor kind: read active tenants for the storefront merchant
--     profile projection (service already exposes only public-safe columns;
--     RLS bounds rows, the service bounds columns)
--   - anonymous: insert only, via the 082 onboarding bootstrap policies
--
-- Column-level sensitivity (TIN, legal identity) is NOT enforceable through
-- row-level security; services project bounded column sets. The database
-- boundary here is row isolation, not column redaction.

ALTER TABLE "Tenant" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Tenant" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_own_select ON "Tenant";
CREATE POLICY tenant_own_select ON "Tenant"
FOR SELECT
USING (
  app.current_actor_kind() = 'tenant'
  AND id = app.current_tenant_id()
);

DROP POLICY IF EXISTS tenant_own_update ON "Tenant";
CREATE POLICY tenant_own_update ON "Tenant"
FOR UPDATE
USING (
  app.current_actor_kind() = 'tenant'
  AND id = app.current_tenant_id()
)
WITH CHECK (
  app.current_actor_kind() = 'tenant'
  AND id = app.current_tenant_id()
);

-- Column-level governance cannot use self-referential policy subqueries
-- (infinite recursion), so lifecycle status and verification state are
-- protected by trigger: tenant actors may never write them, while platform
-- actors (governance) and the bootstrap/migration roles may.
CREATE OR REPLACE FUNCTION app.protect_tenant_governed_columns()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF app.current_actor_kind() = 'tenant' THEN
    -- Lifecycle status is fully platform-governed: tenant actors never write it.
    IF NEW.status IS DISTINCT FROM OLD.status THEN
      RAISE EXCEPTION 'tenant lifecycle status is platform-governed';
    END IF;
    -- Verification state is platform-governed with one sanctioned tenant
    -- transition: editing compliance evidence resets verification to
    -- 'unverified' because previously reviewed evidence no longer matches
    -- the declared identity. Downgrades are safe; upgrades never are.
    IF NEW."verificationStatus" IS DISTINCT FROM OLD."verificationStatus"
       AND NEW."verificationStatus" <> 'unverified' THEN
      RAISE EXCEPTION 'tenant verification state is platform-governed';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tenant_governed_columns_guard ON "Tenant";
CREATE TRIGGER tenant_governed_columns_guard
BEFORE UPDATE ON "Tenant"
FOR EACH ROW
EXECUTE FUNCTION app.protect_tenant_governed_columns();

DROP POLICY IF EXISTS tenant_platform_all ON "Tenant";
CREATE POLICY tenant_platform_all ON "Tenant"
FOR ALL
USING (app.current_actor_kind() = 'platform')
WITH CHECK (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS tenant_customer_read_active ON "Tenant";
CREATE POLICY tenant_customer_read_active ON "Tenant"
FOR SELECT
USING (
  app.current_actor_kind() = 'customer'
  AND status = 'active'
);

DROP POLICY IF EXISTS tenant_public_read_active ON "Tenant";
CREATE POLICY tenant_public_read_active ON "Tenant"
FOR SELECT
USING (
  app.current_actor_kind() = 'public'
  AND status = 'active'
);
