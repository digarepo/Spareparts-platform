-- Tenant onboarding bootstrap: merchant self-registration.
--
-- A prospective merchant registers through the public endpoint with no
-- existing session. Following the customer-registration precedent (033),
-- the ONLY write path is this SECURITY DEFINER function owned by the
-- bootstrap role; anonymous callers hold no table-level INSERT grants on
-- IAM tables. The function atomically creates:
--   - Tenant row in 'pending' lifecycle status (never publicly visible,
--     never sellable until platform approval)
--   - Identity + Account (tenant scope) + PasswordCredential for the owner
--   - AccountRole grant for the tenant_owner role (protected bootstrap
--     identity per packages/db/ops/tenant-staff-roles.sql)
--
-- Platform approval/rejection is a separate governed transition on the
-- Tenant status column performed by tenant-admin service endpoints.

DROP FUNCTION IF EXISTS app.bootstrap_register_tenant(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) CASCADE;
CREATE FUNCTION app.bootstrap_register_tenant(
  p_tenant_id TEXT,
  p_tenant_name TEXT,
  p_identity_id TEXT,
  p_email TEXT,
  p_password_hash TEXT,
  p_account_id TEXT
)
RETURNS TABLE(
  tenant_id TEXT,
  identity_id TEXT,
  account_id TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF app.current_actor_kind() IS DISTINCT FROM 'anonymous' THEN
    RAISE EXCEPTION 'app.bootstrap_register_tenant is only callable within the anonymous pre-auth boundary';
  END IF;

  -- Minimal sanity checks; full validation lives in the contract layer.
  IF p_tenant_id IS NULL OR p_identity_id IS NULL OR p_account_id IS NULL
     OR p_tenant_name IS NULL OR length(btrim(p_tenant_name)) < 2
     OR p_email IS NULL OR p_email !~ '^[^@\s]+@[^@\s]+$'
     OR p_password_hash IS NULL OR length(p_password_hash) = 0 THEN
    RAISE EXCEPTION 'invalid tenant registration arguments';
  END IF;

  -- The tenant_owner role must be provisioned; failing closed here is
  -- correct because an ownerless tenant cannot be governed.
  IF NOT EXISTS (SELECT 1 FROM "Role" WHERE code = 'tenant_owner' AND "scopeCode" = 'tenant') THEN
    RAISE EXCEPTION 'tenant_owner role is not provisioned';
  END IF;

  INSERT INTO "Tenant" (id, name, status, "verificationStatus", "createdAt", "updatedAt")
  VALUES (p_tenant_id, btrim(p_tenant_name), 'pending', 'unverified', now(), now());

  INSERT INTO "Identity" (id, email, "lifecycleStatusCode", "createdAt", "updatedAt")
  VALUES (p_identity_id, p_email, 'active', now(), now());

  INSERT INTO "Account" (id, "identityId", "scopeCode", "tenantId", "accountStatusCode", "createdAt", "updatedAt")
  VALUES (p_account_id, p_identity_id, 'tenant', p_tenant_id, 'active', now(), now());

  INSERT INTO "PasswordCredential" ("identityId", "passwordHash", algorithm, "createdAt", "updatedAt")
  VALUES (p_identity_id, p_password_hash, 'argon2id', now(), now());

  INSERT INTO "AccountRole" (id, "accountId", "roleCode", "assignedBy", reason, "assignedAt")
  VALUES (
    p_account_id || '_owner',
    p_account_id,
    'tenant_owner',
    p_account_id,
    'tenant self-registration bootstrap',
    now()
  );

  RETURN QUERY
  SELECT p_tenant_id, p_identity_id, p_account_id;
END;
$$;
ALTER FUNCTION app.bootstrap_register_tenant(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) OWNER TO spareparts_bootstrap;

-- Bootstrap role grants for the tables the function writes. RLS posture on
-- Tenant itself is handled separately; these grants only extend the IAM
-- bootstrap role so the SECURITY DEFINER function can execute.
GRANT SELECT, INSERT ON "Tenant" TO spareparts_bootstrap;
GRANT SELECT, INSERT ON "AccountRole" TO spareparts_bootstrap;
GRANT SELECT ON "Role" TO spareparts_bootstrap;

-- The application role invokes the function through the pre-auth whitelist.
GRANT EXECUTE ON FUNCTION app.bootstrap_register_tenant(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO spareparts_app;

-- ---------------------------------------------------------------------------
-- Bootstrap insert policies (anonymous actor kind — defense in depth)
-- ---------------------------------------------------------------------------
-- Even if the pre-auth API boundary regresses, direct SQL under the anonymous
-- actor kind stays bounded to exactly the self-registration shape:
--   - Tenant rows start `pending`/`unverified` (never active, never verified)
--   - Accounts bind only to tenants that are still pending
--   - The only grantable role is tenant_owner on those same pending tenants
-- Active/verified tenants can never gain accounts or roles through this path.

DROP POLICY IF EXISTS tenant_bootstrap_insert ON "Tenant";
CREATE POLICY tenant_bootstrap_insert ON "Tenant"
FOR INSERT
WITH CHECK (
  app.current_actor_kind() = 'anonymous'
  AND status = 'pending'
  AND "verificationStatus" = 'unverified'
);

DROP POLICY IF EXISTS account_tenant_bootstrap_insert ON "Account";
CREATE POLICY account_tenant_bootstrap_insert ON "Account"
FOR INSERT
WITH CHECK (
  app.current_actor_kind() = 'anonymous'
  AND "scopeCode" = 'tenant'
  AND "tenantId" IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM "Tenant" t
    WHERE t.id = "Account"."tenantId"
      AND t.status = 'pending'
  )
);

DROP POLICY IF EXISTS account_role_tenant_bootstrap_insert ON "AccountRole";
CREATE POLICY account_role_tenant_bootstrap_insert ON "AccountRole"
FOR INSERT
WITH CHECK (
  app.current_actor_kind() = 'anonymous'
  AND "roleCode" = 'tenant_owner'
  AND EXISTS (
    SELECT 1 FROM "Account" a
    JOIN "Tenant" t ON t.id = a."tenantId"
    WHERE a.id = "AccountRole"."accountId"
      AND a."scopeCode" = 'tenant'
      AND t.status = 'pending'
  )
);

-- Tenant table privileges for the bootstrap role's SECURITY DEFINER write.
-- (Account/AccountRole/Identity/PasswordCredential grants already exist in 033.)
REVOKE ALL ON FUNCTION app.bootstrap_register_tenant(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;

-- Function-owner bypass policies: the SECURITY DEFINER bootstrap function
-- executes as spareparts_bootstrap. RLS still applies under FORCE, so the
-- role needs row access on the tables the function writes. The anonymous
-- actor-kind policies above remain as defense in depth; these are the
-- operational grants. The bootstrap role is NOLOGIN and unreachable outside
-- the function boundary.
DROP POLICY IF EXISTS iam_bootstrap_fn_tenant ON "Tenant";
CREATE POLICY iam_bootstrap_fn_tenant ON "Tenant"
FOR ALL
USING (current_user = 'spareparts_bootstrap')
WITH CHECK (current_user = 'spareparts_bootstrap');

DROP POLICY IF EXISTS iam_bootstrap_fn_account_role ON "AccountRole";
CREATE POLICY iam_bootstrap_fn_account_role ON "AccountRole"
FOR ALL
USING (current_user = 'spareparts_bootstrap')
WITH CHECK (current_user = 'spareparts_bootstrap');
