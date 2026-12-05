-- password_reset_tokens stores SHA-256 hashes of bearer reset links only.
-- The pre-auth boundary resolves and consumes tokens by hash; raw tokens are
-- never persisted. UPDATE is required only for single-use consumption and
-- superseding older unused tokens.

BEGIN;

GRANT SELECT, INSERT, UPDATE ON "password_reset_tokens" TO spareparts_app;
GRANT SELECT ON "password_reset_tokens" TO spareparts_bootstrap;

COMMIT;

-- Revokes sessions only after resolving the identity from an unexpired,
-- unconsumed reset-token hash. Callers therefore cannot name an arbitrary
-- victim identity; possession of the unguessable bearer secret is the proof.
DROP FUNCTION IF EXISTS app.revoke_sessions_by_reset_token(TEXT) CASCADE;
CREATE FUNCTION app.revoke_sessions_by_reset_token(p_token_hash TEXT)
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
    RAISE EXCEPTION 'app.revoke_sessions_by_reset_token is only callable within the anonymous pre-auth boundary';
  END IF;

  SELECT prt."identity_id" INTO v_identity_id
  FROM "password_reset_tokens" prt
  WHERE prt."token_hash" = p_token_hash
    AND prt."used_at" IS NULL
    AND prt."expires_at" > now();

  IF NOT FOUND THEN
    RETURN 0;
  END IF;

  UPDATE "Session" s
  SET "revokedAt" = now(), "revokedReasonCode" = 'password_reset'
  WHERE s."identityId" = v_identity_id
    AND s."revokedAt" IS NULL;
  GET DIAGNOSTICS revoked_count = ROW_COUNT;
  RETURN revoked_count;
END;
$$;
ALTER FUNCTION app.revoke_sessions_by_reset_token(TEXT) OWNER TO spareparts_bootstrap;
REVOKE ALL ON FUNCTION app.revoke_sessions_by_reset_token(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.revoke_sessions_by_reset_token(TEXT) TO spareparts_app;
