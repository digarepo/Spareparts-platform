-- Customer registration may carry initial profile preferences (display name,
-- phone). The atomic write stays inside the SECURITY DEFINER bootstrap
-- function: anonymous pre-auth callers hold no table-level INSERT grants, so
-- the profile row must be created by the same boundary that creates the
-- identity, account, and credential. Display name and phone are optional and
-- nullable; when both are absent no profile row is created, matching the
-- established posture that the row exists only once the customer has
-- preferences to store.
DROP FUNCTION IF EXISTS app.bootstrap_register_customer(TEXT, TEXT, TEXT, TEXT) CASCADE;
DROP FUNCTION IF EXISTS app.bootstrap_register_customer(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) CASCADE;
CREATE FUNCTION app.bootstrap_register_customer(
  p_identity_id TEXT,
  p_email TEXT,
  p_password_hash TEXT,
  p_account_id TEXT,
  p_display_name TEXT DEFAULT NULL,
  p_phone TEXT DEFAULT NULL
)
RETURNS TABLE(
  identity_id TEXT,
  email TEXT,
  identity_created_at TIMESTAMP(3),
  identity_updated_at TIMESTAMP(3),
  account_id TEXT,
  account_created_at TIMESTAMP(3),
  account_updated_at TIMESTAMP(3)
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF app.current_actor_kind() IS DISTINCT FROM 'anonymous' THEN
    RAISE EXCEPTION 'app.bootstrap_register_customer is only callable within the anonymous pre-auth boundary';
  END IF;

  -- Minimal sanity checks; full validation lives in the contract layer.
  IF p_identity_id IS NULL OR p_account_id IS NULL
     OR p_email IS NULL OR p_email !~ '^[^@\s]+@[^@\s]+$'
     OR p_password_hash IS NULL OR length(p_password_hash) = 0 THEN
    RAISE EXCEPTION 'invalid registration arguments';
  END IF;

  -- The phone arrives pre-normalized to E.164 by the contract layer; the
  -- function refuses anything else rather than storing malformed contact data.
  IF p_phone IS NOT NULL AND p_phone !~ '^\+251[79][0-9]{8}$' THEN
    RAISE EXCEPTION 'invalid registration arguments';
  END IF;

  INSERT INTO "Identity" (id, email, "lifecycleStatusCode", "createdAt", "updatedAt")
  VALUES (p_identity_id, p_email, 'active', now(), now());

  INSERT INTO "Account" (id, "identityId", "scopeCode", "tenantId", "accountStatusCode", "createdAt", "updatedAt")
  VALUES (p_account_id, p_identity_id, 'customer', NULL, 'active', now(), now());

  INSERT INTO "PasswordCredential" ("identityId", "passwordHash", algorithm, "createdAt", "updatedAt")
  VALUES (p_identity_id, p_password_hash, 'argon2id', now(), now());

  IF p_display_name IS NOT NULL OR p_phone IS NOT NULL THEN
    INSERT INTO customer_profiles (account_id, display_name, phone, created_at, updated_at)
    VALUES (p_account_id, p_display_name, p_phone, now(), now());
  END IF;

  RETURN QUERY
  SELECT i.id, i.email, i."createdAt", i."updatedAt",
         a.id, a."createdAt", a."updatedAt"
  FROM "Identity" i, "Account" a
  WHERE i.id = p_identity_id AND a.id = p_account_id;
END;
$$;
ALTER FUNCTION app.bootstrap_register_customer(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) OWNER TO spareparts_bootstrap;

-- Restore the privilege posture of the original definition: no PUBLIC
-- access, execute only for the application role, and the bootstrap owner
-- role may write profile rows exclusively through the security-definer
-- function (the function itself restricts execution to the anonymous
-- pre-auth boundary).
REVOKE ALL ON FUNCTION app.bootstrap_register_customer(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.bootstrap_register_customer(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO spareparts_app;

GRANT SELECT, INSERT ON "customer_profiles" TO spareparts_bootstrap;

DROP POLICY IF EXISTS iam_bootstrap_fn_customer_profiles ON "customer_profiles";
CREATE POLICY iam_bootstrap_fn_customer_profiles ON "customer_profiles"
FOR ALL
USING (current_user = 'spareparts_bootstrap')
WITH CHECK (current_user = 'spareparts_bootstrap');
