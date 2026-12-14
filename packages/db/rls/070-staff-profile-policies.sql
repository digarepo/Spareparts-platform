-- RLS-70: Staff profiles
--
-- staff_profiles holds personal details for platform accounts. Platform actors
-- may read profiles (service-level permission gates who may query them) but
-- only the owning account may insert or update its own row. Deletes are
-- restricted to the owner; account cascade deletion removes the row.

ALTER TABLE staff_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_profiles FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON staff_profiles TO spareparts_app;

DROP POLICY IF EXISTS staff_profiles_platform_select ON staff_profiles;
CREATE POLICY staff_profiles_platform_select ON staff_profiles
FOR SELECT
USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS staff_profiles_owner_insert ON staff_profiles;
CREATE POLICY staff_profiles_owner_insert ON staff_profiles
FOR INSERT
WITH CHECK (
  app.current_actor_kind() = 'platform'
  AND account_id = current_setting('app.account_id', true)
);

DROP POLICY IF EXISTS staff_profiles_owner_update ON staff_profiles;
CREATE POLICY staff_profiles_owner_update ON staff_profiles
FOR UPDATE
USING (
  app.current_actor_kind() = 'platform'
  AND account_id = current_setting('app.account_id', true)
)
WITH CHECK (
  app.current_actor_kind() = 'platform'
  AND account_id = current_setting('app.account_id', true)
);

DROP POLICY IF EXISTS staff_profiles_owner_delete ON staff_profiles;
CREATE POLICY staff_profiles_owner_delete ON staff_profiles
FOR DELETE
USING (
  app.current_actor_kind() = 'platform'
  AND account_id = current_setting('app.account_id', true)
);
