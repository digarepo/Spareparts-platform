-- RLS-87: Customer profile and saved-address ownership policies
--
-- Customer accounts are platform-wide customer-scope accounts with no tenant
-- ownership. Tenant isolation is therefore structural rather than row-based:
-- tenant and platform actors receive no policies at all on these tables, and
-- customer rows are visible only when their account_id equals the verified
-- customer Account id carried in both app.account_id and
-- app.current_customer_id. Client-supplied account ids have no effect.
--
-- Physical DELETE is intentionally not granted. API deletion is archival so
-- mutable preferences cannot be confused with immutable order snapshots and
-- default references can be cleared atomically before archival.

BEGIN;

ALTER TABLE "customer_profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "customer_profiles" FORCE ROW LEVEL SECURITY;
ALTER TABLE "customer_addresses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "customer_addresses" FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON "customer_profiles" TO spareparts_app;
GRANT SELECT, INSERT, UPDATE ON "customer_addresses" TO spareparts_app;

DROP POLICY IF EXISTS customer_profiles_owner_select ON "customer_profiles";
CREATE POLICY customer_profiles_owner_select ON "customer_profiles"
FOR SELECT
USING (
  app.current_actor_kind() = 'customer'
  AND account_id = nullif(current_setting('app.account_id', true), '')
  AND account_id = nullif(current_setting('app.current_customer_id', true), '')
);

DROP POLICY IF EXISTS customer_profiles_owner_insert ON "customer_profiles";
CREATE POLICY customer_profiles_owner_insert ON "customer_profiles"
FOR INSERT
WITH CHECK (
  app.current_actor_kind() = 'customer'
  AND account_id = nullif(current_setting('app.account_id', true), '')
  AND account_id = nullif(current_setting('app.current_customer_id', true), '')
);

DROP POLICY IF EXISTS customer_profiles_owner_update ON "customer_profiles";
CREATE POLICY customer_profiles_owner_update ON "customer_profiles"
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

DROP POLICY IF EXISTS customer_profiles_no_delete ON "customer_profiles";
CREATE POLICY customer_profiles_no_delete ON "customer_profiles"
FOR DELETE
USING (false);

DROP POLICY IF EXISTS customer_addresses_owner_select ON "customer_addresses";
CREATE POLICY customer_addresses_owner_select ON "customer_addresses"
FOR SELECT
USING (
  app.current_actor_kind() = 'customer'
  AND account_id = nullif(current_setting('app.account_id', true), '')
  AND account_id = nullif(current_setting('app.current_customer_id', true), '')
);

DROP POLICY IF EXISTS customer_addresses_owner_insert ON "customer_addresses";
CREATE POLICY customer_addresses_owner_insert ON "customer_addresses"
FOR INSERT
WITH CHECK (
  app.current_actor_kind() = 'customer'
  AND account_id = nullif(current_setting('app.account_id', true), '')
  AND account_id = nullif(current_setting('app.current_customer_id', true), '')
);

DROP POLICY IF EXISTS customer_addresses_owner_update ON "customer_addresses";
CREATE POLICY customer_addresses_owner_update ON "customer_addresses"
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

DROP POLICY IF EXISTS customer_addresses_no_delete ON "customer_addresses";
CREATE POLICY customer_addresses_no_delete ON "customer_addresses"
FOR DELETE
USING (false);

-- A profile default may reference only an active address owned by the same
-- customer Account. This is database defense in depth behind the service's
-- ownership lookup; it closes cross-customer references even if a future
-- service path forgets the application-level check.
CREATE OR REPLACE FUNCTION app.enforce_customer_default_address_ownership()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_address_owner TEXT;
BEGIN
  IF NEW.default_address_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT ca.account_id INTO v_address_owner
  FROM "customer_addresses" ca
  WHERE ca.id = NEW.default_address_id
    AND ca.archived_at IS NULL;

  IF NOT FOUND OR v_address_owner IS DISTINCT FROM NEW.account_id THEN
    RAISE EXCEPTION 'customer default address must be an active address owned by the customer';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS customer_profiles_default_address_guard ON "customer_profiles";
CREATE TRIGGER customer_profiles_default_address_guard
BEFORE INSERT OR UPDATE OF default_address_id, account_id ON "customer_profiles"
FOR EACH ROW
EXECUTE FUNCTION app.enforce_customer_default_address_ownership();

-- Archival of a currently selected default would leave mutable state pointing
-- at inactive data. The service clears the reference in the same transaction
-- before archiving; this trigger makes violating paths fail rather than
-- silently producing an inconsistent lifecycle state.
CREATE OR REPLACE FUNCTION app.prevent_archiving_default_customer_address()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.archived_at IS NOT NULL
     AND OLD.archived_at IS NULL
     AND EXISTS (
       SELECT 1
       FROM "customer_profiles" cp
       WHERE cp.default_address_id = NEW.id
     ) THEN
    RAISE EXCEPTION 'clear the customer default address before archiving it';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS customer_addresses_archive_default_guard ON "customer_addresses";
CREATE TRIGGER customer_addresses_archive_default_guard
BEFORE UPDATE OF archived_at ON "customer_addresses"
FOR EACH ROW
EXECUTE FUNCTION app.prevent_archiving_default_customer_address();

COMMIT;
