-- email_verification_tokens stores SHA-256 hashes of bearer verification
-- links only. Raw tokens are never persisted. Unlike the earlier token
-- tables, the application role receives no direct table DML here: issuance
-- and consumption happen only through narrow bootstrap-owned functions.

BEGIN;

ALTER TABLE "email_verification_tokens" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "email_verification_tokens" FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON "email_verification_tokens" TO spareparts_bootstrap;
-- The consume function may only write the verification state and audit timestamp
-- columns on Identity, not arbitrary identity fields.
GRANT UPDATE ("email_verified_at", "updatedAt") ON "Identity" TO spareparts_bootstrap;

DROP POLICY IF EXISTS email_verification_tokens_bootstrap ON "email_verification_tokens";
CREATE POLICY email_verification_tokens_bootstrap ON "email_verification_tokens"
FOR ALL
USING (current_user = 'spareparts_bootstrap')
WITH CHECK (current_user = 'spareparts_bootstrap');

COMMIT;

-- Issues a verification-token hash for an active customer identity. Anonymous
-- issuance is limited to the seconds immediately after self-registration;
-- later resends must run in the owning authenticated customer context.
DROP FUNCTION IF EXISTS app.issue_email_verification_token(TEXT, TEXT, TEXT, TIMESTAMPTZ) CASCADE;
CREATE FUNCTION app.issue_email_verification_token(
  p_id TEXT,
  p_token_hash TEXT,
  p_identity_id TEXT,
  p_expires_at TIMESTAMPTZ
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_kind TEXT;
  v_account_id TEXT;
  v_account_created_at TIMESTAMP(3);
BEGIN
  v_actor_kind := app.current_actor_kind();

  IF p_expires_at <= now() THEN
    RAISE EXCEPTION 'email verification token expiry must be in the future';
  END IF;

  IF v_actor_kind = 'anonymous' THEN
    SELECT a.id, a."createdAt" INTO v_account_id, v_account_created_at
    FROM "Account" a
    WHERE a."identityId" = p_identity_id
      AND a."scopeCode" = 'customer'
      AND a."tenantId" IS NULL
      AND a."accountStatusCode" = 'active'
    ORDER BY a."createdAt"
    LIMIT 1;

    IF NOT FOUND OR v_account_created_at < now() - INTERVAL '10 minutes' THEN
      RAISE EXCEPTION 'email verification token issuance is not permitted for this identity';
    END IF;
  ELSIF v_actor_kind = 'customer' THEN
    SELECT a.id INTO v_account_id
    FROM "Account" a
    WHERE a.id = nullif(current_setting('app.account_id', true), '')
      AND a."identityId" = p_identity_id
      AND a."scopeCode" = 'customer'
      AND a."tenantId" IS NULL
      AND a."accountStatusCode" = 'active'
    LIMIT 1;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'email verification token issuance is not permitted for this identity';
    END IF;
  ELSE
    RAISE EXCEPTION 'app.issue_email_verification_token requires an anonymous registration or owning customer boundary';
  END IF;

  -- A new link supersedes older outstanding links. used_at therefore means
  -- either consumed or intentionally invalidated, never a raw-token state.
  UPDATE "email_verification_tokens" evt
  SET used_at = now()
  WHERE evt.identity_id = p_identity_id
    AND evt.used_at IS NULL;

  INSERT INTO "email_verification_tokens" (id, token_hash, identity_id, expires_at)
  VALUES (p_id, p_token_hash, p_identity_id, p_expires_at);
END;
$$;
ALTER FUNCTION app.issue_email_verification_token(TEXT, TEXT, TEXT, TIMESTAMPTZ) OWNER TO spareparts_bootstrap;
REVOKE ALL ON FUNCTION app.issue_email_verification_token(TEXT, TEXT, TEXT, TIMESTAMPTZ) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.issue_email_verification_token(TEXT, TEXT, TEXT, TIMESTAMPTZ) TO spareparts_app;

-- Consumes exactly one unexpired token hash, marks the identity verified, and
-- invalidates every other outstanding verification link for that identity.
-- Possession of the unguessable bearer secret is the proof; callers cannot
-- name an arbitrary identity.
DROP FUNCTION IF EXISTS app.consume_email_verification_token(TEXT) CASCADE;
CREATE FUNCTION app.consume_email_verification_token(p_token_hash TEXT)
RETURNS TABLE(identity_id TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_token_id TEXT;
  v_identity_id TEXT;
  consumed_count INTEGER;
BEGIN
  IF app.current_actor_kind() IS DISTINCT FROM 'anonymous' THEN
    RAISE EXCEPTION 'app.consume_email_verification_token is only callable within the anonymous pre-auth boundary';
  END IF;

  SELECT evt.id, evt.identity_id INTO v_token_id, v_identity_id
  FROM "email_verification_tokens" evt
  WHERE evt.token_hash = p_token_hash
    AND evt.used_at IS NULL
    AND evt.expires_at > now()
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  UPDATE "email_verification_tokens" evt
  SET used_at = now()
  WHERE evt.id = v_token_id
    AND evt.used_at IS NULL;
  GET DIAGNOSTICS consumed_count = ROW_COUNT;
  IF consumed_count <> 1 THEN
    RETURN;
  END IF;

  UPDATE "Identity" i
  SET "email_verified_at" = COALESCE(i."email_verified_at", now()),
      "updatedAt" = now()
  WHERE i.id = v_identity_id;

  UPDATE "email_verification_tokens" evt
  SET used_at = now()
  WHERE evt.identity_id = v_identity_id
    AND evt.used_at IS NULL;

  RETURN QUERY SELECT v_identity_id::TEXT;
END;
$$;
ALTER FUNCTION app.consume_email_verification_token(TEXT) OWNER TO spareparts_bootstrap;
REVOKE ALL ON FUNCTION app.consume_email_verification_token(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.consume_email_verification_token(TEXT) TO spareparts_app;
