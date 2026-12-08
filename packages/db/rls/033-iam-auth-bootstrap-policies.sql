-- RLS-33: IAM authentication-bootstrap policies (pre-auth boundary)
-- Blueprints: Domain B (Data & Environment Enforcement), Domain C (Identity & Scope),
--             Domain E (Authentication & Trust Boundaries)
-- Phase: 03 IAM
--
-- The unauthenticated -> authenticated boundary (register/login/refresh/logout)
-- requires a minimal set of IAM operations before any identity exists.
-- The API establishes a pre-auth context which maps to app.actor_kind='anonymous'.
--
-- Design rules enforced here:
--   * Anonymous callers get NO table-level SELECT on Account/Session
--     (no enumeration of IAM records).
--   * All Account/Session bootstrap access happens through narrow
--     SECURITY DEFINER functions owned by the dedicated NOLOGIN role
--     `spareparts_bootstrap`. Policies keyed on
--     `current_user = 'spareparts_bootstrap'` can only ever be satisfied
--     inside those functions — clients cannot SET ROLE into it because no
--     role membership is ever granted. This remains correct under
--     FORCE ROW LEVEL SECURITY, where even table owners are subject.
--   * Every bootstrap function self-enforces the boundary: it refuses to
--     run unless the session is under the anonymous pre-auth context, and
--     state-changing functions validate security-sensitive identifiers
--     (token families / successor sessions) rather than trusting
--     caller-supplied identity or account IDs.
--   * EXECUTE on bootstrap functions is granted only to the application
--     group role `spareparts_app` (the app login role is a member). PUBLIC
--     execute is revoked. Helper functions such as app.current_actor_kind()
--     keep PUBLIC execute because RLS policies evaluate them in every
--     session.
--   * Anonymous INSERT is additionally permitted via the narrow WITH CHECK
--     policies below (customer self-registration) as defense-in-depth.

-- ---------------------------------------------------------------------------
-- Roles: bootstrap function owner + application group role
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'spareparts_bootstrap') THEN
    CREATE ROLE spareparts_bootstrap NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'spareparts_app') THEN
    CREATE ROLE spareparts_app NOLOGIN;
  END IF;
END;
$$;

-- The bootstrap role needs schema access (to resolve sibling app.*
-- functions) and table privileges; RLS still applies to it via the
-- current_user-keyed policies below (FORCE RLS leaves no owner bypass).
GRANT USAGE ON SCHEMA public TO spareparts_bootstrap;
GRANT USAGE ON SCHEMA app TO spareparts_bootstrap;
GRANT SELECT, INSERT ON "Identity" TO spareparts_bootstrap;
GRANT SELECT, INSERT ON "PasswordCredential" TO spareparts_bootstrap;
GRANT SELECT, INSERT, UPDATE ON "Account" TO spareparts_bootstrap;
GRANT SELECT, INSERT, UPDATE ON "Session" TO spareparts_bootstrap;

-- The application role needs schema usage on app to invoke the functions.
GRANT USAGE ON SCHEMA app TO spareparts_app;

-- ---------------------------------------------------------------------------
-- Bootstrap lookup functions (SECURITY DEFINER — no anonymous table SELECT)
-- ---------------------------------------------------------------------------

-- Resolves the account an identity is authenticating against.
-- Returns the single account matching identity + scope + tenant, or no rows.
-- Bounded: requires knowing the unguessable identity ULID; returns at most
-- one account — not an enumeration vector.
DROP FUNCTION IF EXISTS app.lookup_auth_account(TEXT, TEXT, TEXT) CASCADE;
CREATE FUNCTION app.lookup_auth_account(
  p_identity_id TEXT,
  p_scope_code TEXT,
  p_tenant_id TEXT
)
RETURNS TABLE(
  id TEXT,
  "identityId" TEXT,
  "scopeCode" TEXT,
  "tenantId" TEXT,
  "accountStatusCode" TEXT,
  "createdAt" TIMESTAMP(3),
  "updatedAt" TIMESTAMP(3)
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF app.current_actor_kind() IS DISTINCT FROM 'anonymous' THEN
    RAISE EXCEPTION 'app.lookup_auth_account is only callable within the anonymous pre-auth boundary';
  END IF;

  -- Tenant sign-in is email-first: when no tenant id is supplied the
  -- identity's tenant membership is inferred. Single-store staff dominate;
  -- deterministic oldest-account ordering keeps multi-store behavior stable
  -- until explicit store selection exists.
  IF p_tenant_id IS NULL AND p_scope_code = 'tenant' THEN
    RETURN QUERY
    SELECT a.id, a."identityId", a."scopeCode", a."tenantId",
           a."accountStatusCode", a."createdAt", a."updatedAt"
    FROM "Account" a
    WHERE a."identityId" = p_identity_id
      AND a."scopeCode" = p_scope_code
    ORDER BY a."createdAt"
    LIMIT 1;
    RETURN;
  END IF;

  RETURN QUERY
  SELECT a.id, a."identityId", a."scopeCode", a."tenantId",
         a."accountStatusCode", a."createdAt", a."updatedAt"
  FROM "Account" a
  WHERE a."identityId" = p_identity_id
    AND a."scopeCode" = p_scope_code
    AND a."tenantId" IS NOT DISTINCT FROM p_tenant_id
  LIMIT 1;
END;
$$;
ALTER FUNCTION app.lookup_auth_account(TEXT, TEXT, TEXT) OWNER TO spareparts_bootstrap;

-- Resolves a session row by refresh-token family for token rotation.
-- Returns the session or no rows; the application applies expiry/grace logic.
-- Bounded: token families are unguessable ULIDs.
DROP FUNCTION IF EXISTS app.get_auth_session(TEXT) CASCADE;
CREATE FUNCTION app.get_auth_session(p_token_family TEXT)
RETURNS TABLE(
  id TEXT,
  "identityId" TEXT,
  "accountId" TEXT,
  "scopeCode" TEXT,
  "tenantId" TEXT,
  "createdAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  "revokedReasonCode" TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF app.current_actor_kind() IS DISTINCT FROM 'anonymous' THEN
    RAISE EXCEPTION 'app.get_auth_session is only callable within the anonymous pre-auth boundary';
  END IF;

  RETURN QUERY
  SELECT s.id, s."identityId", s."accountId", s."scopeCode", s."tenantId",
         s."createdAt", s."expiresAt", s."revokedAt", s."revokedReasonCode"
  FROM "Session" s
  WHERE s."tokenFamily" = p_token_family
  LIMIT 1;
END;
$$;
ALTER FUNCTION app.get_auth_session(TEXT) OWNER TO spareparts_bootstrap;

-- Validates that a session being inserted exactly matches its parent
-- account's scope and tenant AND that the account is active.
-- Prevents forged cross-scope sessions and sessions on dead accounts.
DROP FUNCTION IF EXISTS app.session_matches_account(TEXT, TEXT, TEXT) CASCADE;
CREATE FUNCTION app.session_matches_account(
  p_account_id TEXT,
  p_scope_code TEXT,
  p_tenant_id TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF app.current_actor_kind() IS DISTINCT FROM 'anonymous' THEN
    RAISE EXCEPTION 'app.session_matches_account is only callable within the anonymous pre-auth boundary';
  END IF;

  RETURN EXISTS(
    SELECT 1
    FROM "Account" a
    WHERE a.id = p_account_id
      AND a."scopeCode" = p_scope_code
      AND a."tenantId" IS NOT DISTINCT FROM p_tenant_id
      AND a."accountStatusCode" = 'active'
  );
END;
$$;
ALTER FUNCTION app.session_matches_account(TEXT, TEXT, TEXT) OWNER TO spareparts_bootstrap;

-- Returns TRUE when an active (unrevoked, unexpired) session exists for the
-- identity+account that was created after the given timestamp. Used to
-- distinguish a refresh-rotation race (a successor exists — retry allowed)
-- from an explicit revocation such as logout (no successor — deny).
DROP FUNCTION IF EXISTS app.has_active_successor_session(TEXT, TEXT, TIMESTAMP) CASCADE;
CREATE FUNCTION app.has_active_successor_session(
  p_identity_id TEXT,
  p_account_id TEXT,
  p_created_at TIMESTAMP
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF app.current_actor_kind() IS DISTINCT FROM 'anonymous' THEN
    RAISE EXCEPTION 'app.has_active_successor_session is only callable within the anonymous pre-auth boundary';
  END IF;

  RETURN EXISTS(
    SELECT 1
    FROM "Session" s
    WHERE s."identityId" = p_identity_id
      AND s."accountId" = p_account_id
      AND s."revokedAt" IS NULL
      AND s."expiresAt" > now()
      AND s."createdAt" > p_created_at
  );
END;
$$;
ALTER FUNCTION app.has_active_successor_session(TEXT, TEXT, TIMESTAMP) OWNER TO spareparts_bootstrap;

-- ---------------------------------------------------------------------------
-- Bootstrap write functions (SECURITY DEFINER)
-- ---------------------------------------------------------------------------

-- Atomic customer self-registration: creates Identity + Account (customer
-- scope, no tenant) + PasswordCredential in one function call. The
-- function is the ONLY write path for pre-auth registration — the WITH
-- CHECK policies below remain as defense-in-depth for direct inserts.
DROP FUNCTION IF EXISTS app.bootstrap_register_customer(TEXT, TEXT, TEXT, TEXT) CASCADE;
CREATE FUNCTION app.bootstrap_register_customer(
  p_identity_id TEXT,
  p_email TEXT,
  p_password_hash TEXT,
  p_account_id TEXT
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

  INSERT INTO "Identity" (id, email, "lifecycleStatusCode", "createdAt", "updatedAt")
  VALUES (p_identity_id, p_email, 'active', now(), now());

  INSERT INTO "Account" (id, "identityId", "scopeCode", "tenantId", "accountStatusCode", "createdAt", "updatedAt")
  VALUES (p_account_id, p_identity_id, 'customer', NULL, 'active', now(), now());

  INSERT INTO "PasswordCredential" ("identityId", "passwordHash", algorithm, "createdAt", "updatedAt")
  VALUES (p_identity_id, p_password_hash, 'argon2id', now(), now());

  RETURN QUERY
  SELECT i.id, i.email, i."createdAt", i."updatedAt",
         a.id, a."createdAt", a."updatedAt"
  FROM "Identity" i, "Account" a
  WHERE i.id = p_identity_id AND a.id = p_account_id;
END;
$$;
ALTER FUNCTION app.bootstrap_register_customer(TEXT, TEXT, TEXT, TEXT) OWNER TO spareparts_bootstrap;

-- Issues a session bound to a refresh-token family. Refuses to insert a
-- session whose scope/tenant do not exactly match an active account.
-- A forged session row is inert: refresh still requires a signed JWT.
DROP FUNCTION IF EXISTS app.insert_auth_session(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMP) CASCADE;
CREATE FUNCTION app.insert_auth_session(
  p_id TEXT,
  p_identity_id TEXT,
  p_account_id TEXT,
  p_scope_code TEXT,
  p_tenant_id TEXT,
  p_token_family TEXT,
  p_expires_at TIMESTAMP
)
RETURNS TABLE(
  id TEXT,
  "identityId" TEXT,
  "accountId" TEXT,
  "scopeCode" TEXT,
  "tenantId" TEXT,
  "tokenFamily" TEXT,
  "createdAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3)
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF app.current_actor_kind() IS DISTINCT FROM 'anonymous' THEN
    RAISE EXCEPTION 'app.insert_auth_session is only callable within the anonymous pre-auth boundary';
  END IF;

  IF NOT app.session_matches_account(p_account_id, p_scope_code, p_tenant_id) THEN
    RAISE EXCEPTION 'session scope/tenant does not match an active account';
  END IF;

  -- The session must actually belong to the identity being claimed.
  IF NOT EXISTS (
    SELECT 1 FROM "Account" a
    WHERE a.id = p_account_id AND a."identityId" = p_identity_id
  ) THEN
    RAISE EXCEPTION 'session identity does not own the account';
  END IF;

  RETURN QUERY
  INSERT INTO "Session" (id, "identityId", "accountId", "scopeCode", "tenantId", "tokenFamily", "createdAt", "expiresAt")
  VALUES (p_id, p_identity_id, p_account_id, p_scope_code, p_tenant_id, p_token_family, now(), p_expires_at)
  RETURNING
    "Session".id, "Session"."identityId", "Session"."accountId",
    "Session"."scopeCode", "Session"."tenantId", "Session"."tokenFamily",
    "Session"."createdAt", "Session"."expiresAt";
END;
$$;
ALTER FUNCTION app.insert_auth_session(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMP) OWNER TO spareparts_bootstrap;

-- Revokes the active sessions belonging to the same identity+account that
-- are strictly older than the given successor session (refresh-token
-- rotation). The function derives the identity/account from the successor
-- row itself — callers cannot name an arbitrary victim.
--
-- The age bound is what makes concurrent rotations converge instead of
-- annihilating the session chain: when two rotations overlap, the older
-- successor's revocation cannot touch the younger successor, and the
-- younger successor's revocation legitimately retires the older one, so
-- exactly the youngest rotation survives. Successors minted inside the
-- same millisecond may transiently coexist; the next rotation converges
-- them. Security revocations (logout, password reset) use their own
-- age-unbounded functions and remain final.
DROP FUNCTION IF EXISTS app.revoke_auth_sessions(TEXT) CASCADE;
-- Remove the earlier caller-supplied-IDs signature; the function now derives
-- the victim set from the successor session row.
DROP FUNCTION IF EXISTS app.revoke_auth_sessions(TEXT, TEXT, TEXT) CASCADE;
CREATE FUNCTION app.revoke_auth_sessions(p_successor_session_id TEXT)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_identity_id TEXT;
  v_account_id TEXT;
  v_created_at TIMESTAMP(3);
  revoked_count INTEGER;
BEGIN
  IF app.current_actor_kind() IS DISTINCT FROM 'anonymous' THEN
    RAISE EXCEPTION 'app.revoke_auth_sessions is only callable within the anonymous pre-auth boundary';
  END IF;

  SELECT s."identityId", s."accountId", s."createdAt" INTO v_identity_id, v_account_id, v_created_at
  FROM "Session" s
  WHERE s.id = p_successor_session_id
    AND s."revokedAt" IS NULL
    AND s."expiresAt" > now();

  IF NOT FOUND THEN
    RAISE EXCEPTION 'successor session not found or not active';
  END IF;

  UPDATE "Session" s
  SET "revokedAt" = now(), "revokedReasonCode" = 'token_rotation'
  WHERE s."identityId" = v_identity_id
    AND s."accountId" = v_account_id
    AND s."revokedAt" IS NULL
    AND s.id IS DISTINCT FROM p_successor_session_id
    AND s."createdAt" < v_created_at;
  GET DIAGNOSTICS revoked_count = ROW_COUNT;
  RETURN revoked_count;
END;
$$;
ALTER FUNCTION app.revoke_auth_sessions(TEXT) OWNER TO spareparts_bootstrap;

-- Revokes all active sessions for the identity that owns the given refresh
-- token family (logout). Possession of a valid, unguessable token family —
-- already proven by JWT signature validation in the service — is the
-- authorization proof; callers cannot name an arbitrary victim identity.
DROP FUNCTION IF EXISTS app.revoke_sessions_by_identity(TEXT) CASCADE;
DROP FUNCTION IF EXISTS app.revoke_sessions_by_token_family(TEXT) CASCADE;
CREATE FUNCTION app.revoke_sessions_by_token_family(p_token_family TEXT)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_identity_id TEXT;
  revoked_count INTEGER;
BEGIN
  IF app.current_actor_kind() IS DISTINCT FROM 'anonymous' THEN
    RAISE EXCEPTION 'app.revoke_sessions_by_token_family is only callable within the anonymous pre-auth boundary';
  END IF;

  SELECT s."identityId" INTO v_identity_id
  FROM "Session" s
  WHERE s."tokenFamily" = p_token_family;

  IF NOT FOUND THEN
    RETURN 0;
  END IF;

  UPDATE "Session" s
  SET "revokedAt" = now(), "revokedReasonCode" = 'logout'
  WHERE s."identityId" = v_identity_id
    AND s."revokedAt" IS NULL;
  GET DIAGNOSTICS revoked_count = ROW_COUNT;
  RETURN revoked_count;
END;
$$;
ALTER FUNCTION app.revoke_sessions_by_token_family(TEXT) OWNER TO spareparts_bootstrap;

-- ---------------------------------------------------------------------------
-- EXECUTE privileges: application group role only (no PUBLIC).
-- ---------------------------------------------------------------------------

REVOKE ALL ON FUNCTION app.lookup_auth_account(TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.get_auth_session(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.session_matches_account(TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.has_active_successor_session(TEXT, TEXT, TIMESTAMP) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.bootstrap_register_customer(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.insert_auth_session(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMP) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.revoke_auth_sessions(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.revoke_sessions_by_token_family(TEXT) FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- Table privileges for the application group role.
--
-- The application login role must NOT own protected tables — ownership would
-- grant ALTER/DROP/TRUNCATE independent of RLS. The migration role owns the
-- schema; the app group role gets only the DML it needs, still filtered by
-- RLS policies at execution time.
-- ---------------------------------------------------------------------------

GRANT SELECT, INSERT, UPDATE, DELETE ON
  "Identity", "Account", "Session", "PasswordCredential",
  "AccountRole", "Role", "Permission", "RolePermission",
  "Tenant", "User", "TenantMembership", auth_events,
  "Product", "ProductStatus", "ProductStatusHistory",
  "ProductTaxonomy", "ProductTaxonomyHistory", "Variant", "Taxonomy",
  inventory_items, inventory_reservations, inventory_allocations,
  stock_movements, inventory_audit_events,
  carts, cart_items, cart_status_history,
  orders, order_items, order_status_history,
  "CartStatus", "OrderStatus"
TO spareparts_app;

GRANT EXECUTE ON FUNCTION app.lookup_auth_account(TEXT, TEXT, TEXT) TO spareparts_app;
GRANT EXECUTE ON FUNCTION app.get_auth_session(TEXT) TO spareparts_app;
GRANT EXECUTE ON FUNCTION app.session_matches_account(TEXT, TEXT, TEXT) TO spareparts_app;
GRANT EXECUTE ON FUNCTION app.has_active_successor_session(TEXT, TEXT, TIMESTAMP) TO spareparts_app;
GRANT EXECUTE ON FUNCTION app.bootstrap_register_customer(TEXT, TEXT, TEXT, TEXT) TO spareparts_app;
GRANT EXECUTE ON FUNCTION app.insert_auth_session(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMP) TO spareparts_app;
GRANT EXECUTE ON FUNCTION app.revoke_auth_sessions(TEXT) TO spareparts_app;
GRANT EXECUTE ON FUNCTION app.revoke_sessions_by_token_family(TEXT) TO spareparts_app;

-- ---------------------------------------------------------------------------
-- Bootstrap-role policies (reachable only inside SECURITY DEFINER functions)
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS iam_bootstrap_fn_account ON "Account";
CREATE POLICY iam_bootstrap_fn_account ON "Account"
FOR ALL
USING (current_user = 'spareparts_bootstrap')
WITH CHECK (current_user = 'spareparts_bootstrap');

DROP POLICY IF EXISTS iam_bootstrap_fn_session ON "Session";
CREATE POLICY iam_bootstrap_fn_session ON "Session"
FOR ALL
USING (current_user = 'spareparts_bootstrap')
WITH CHECK (current_user = 'spareparts_bootstrap');

-- ---------------------------------------------------------------------------
-- Bootstrap insert policies (anonymous actor kind — defense in depth)
-- ---------------------------------------------------------------------------

-- Anonymous self-registration: customer accounts only, no tenant binding.
-- Platform and tenant accounts are created exclusively by privileged
-- provisioning flows, never via the public registration boundary.
DROP POLICY IF EXISTS account_bootstrap_insert ON "Account";
CREATE POLICY account_bootstrap_insert ON "Account"
FOR INSERT
WITH CHECK (
  app.current_actor_kind() = 'anonymous'
  AND "scopeCode" = 'customer'
  AND "tenantId" IS NULL
);

-- Session issuance at the auth boundary: the session must reference a real,
-- active account and carry exactly that account's scope and tenant.
DROP POLICY IF EXISTS session_bootstrap_insert ON "Session";
CREATE POLICY session_bootstrap_insert ON "Session"
FOR INSERT
WITH CHECK (
  app.current_actor_kind() = 'anonymous'
  AND app.session_matches_account("accountId", "scopeCode", "tenantId")
);
