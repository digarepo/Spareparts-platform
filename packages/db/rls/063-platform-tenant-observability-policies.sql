-- RLS-63: Platform tenant-observability read policies
-- Platform administration requires cross-tenant aggregate observability for
-- governance. These policies are read-only: no platform INSERT, UPDATE, or
-- DELETE policy is added for tenant-owned catalog or membership state.

-- Catalog products remain tenant-owned operational records. Platform actors
-- may read them solely so server-side platform contracts can produce redacted
-- aggregate observability envelopes.
DROP POLICY IF EXISTS product_platform_observability_select ON "Product";
CREATE POLICY product_platform_observability_select ON "Product"
FOR SELECT
USING (app.current_actor_kind() = 'platform');

-- Tenant memberships remain tenant-owned access state. Platform actors may
-- read them solely for governance and aggregate tenant-observability use.
DROP POLICY IF EXISTS tenant_membership_platform_observability_select ON "TenantMembership";
CREATE POLICY tenant_membership_platform_observability_select ON "TenantMembership"
FOR SELECT
USING (app.current_actor_kind() = 'platform');
