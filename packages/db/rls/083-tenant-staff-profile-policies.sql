-- RLS-83: Tenant actor access to staff_profiles
--
-- staff_profiles is scope-agnostic in schema (one row per Account). Platform
-- actors already have owner-write policies from 070. Tenant staff members
-- receive strictly owner-scoped access: a tenant user can only ever read,
-- create, update, or delete the profile row bound to their own account id.
-- Unlike the platform select policy, tenant reads are owner-only — staff
-- directory projections never expose personal profile data cross-account.

DROP POLICY IF EXISTS staff_profiles_tenant_owner_select ON staff_profiles;
CREATE POLICY staff_profiles_tenant_owner_select ON staff_profiles
FOR SELECT
USING (
  app.current_actor_kind() = 'tenant'
  AND account_id = current_setting('app.account_id', true)
);

DROP POLICY IF EXISTS staff_profiles_tenant_owner_insert ON staff_profiles;
CREATE POLICY staff_profiles_tenant_owner_insert ON staff_profiles
FOR INSERT
WITH CHECK (
  app.current_actor_kind() = 'tenant'
  AND account_id = current_setting('app.account_id', true)
);

DROP POLICY IF EXISTS staff_profiles_tenant_owner_update ON staff_profiles;
CREATE POLICY staff_profiles_tenant_owner_update ON staff_profiles
FOR UPDATE
USING (
  app.current_actor_kind() = 'tenant'
  AND account_id = current_setting('app.account_id', true)
)
WITH CHECK (
  app.current_actor_kind() = 'tenant'
  AND account_id = current_setting('app.account_id', true)
);

DROP POLICY IF EXISTS staff_profiles_tenant_owner_delete ON staff_profiles;
CREATE POLICY staff_profiles_tenant_owner_delete ON staff_profiles
FOR DELETE
USING (
  app.current_actor_kind() = 'tenant'
  AND account_id = current_setting('app.account_id', true)
);
