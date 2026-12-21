-- 094-session-token-family-validation.sql
--
-- Immediate session revocation enforcement for access tokens.
--
-- Access tokens are short-lived bearer JWTs. Since the platform hardening
-- they carry the issuing session's token family as a claim, and the
-- platform-scope authentication guard validates that family on every
-- request through this function. Without it, a revoked session's access
-- token would keep performing privileged operations for the remainder of
-- its 15-minute lifetime.
--
-- Security posture:
-- - The family is a high-entropy bearer secret extracted from a
--   cryptographically verified JWT inside the guard. It is never
--   independent caller input, so no actor-kind restriction is required:
--   possession of the family is already established by token validation.
-- - The function returns only a boolean validity decision. It discloses
--   no session metadata beyond what the bearer already holds.
-- - Rotation revocations are not security revocations: the chain continues
--   through a successor session, so rotation-revoked access tokens remain
--   valid for their own short lifetime exactly as before this enforcement.
--   Every other revocation reason terminates the token immediately.

DROP FUNCTION IF EXISTS app.validate_session_token_family(TEXT) CASCADE;
CREATE FUNCTION app.validate_session_token_family(p_token_family TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1
    FROM "Session" s
    WHERE s."tokenFamily" = p_token_family
      AND s."expiresAt" > now()
      AND (s."revokedAt" IS NULL OR s."revokedReasonCode" = 'token_rotation')
  );
END;
$$;
ALTER FUNCTION app.validate_session_token_family(TEXT) OWNER TO spareparts_bootstrap;

REVOKE ALL ON FUNCTION app.validate_session_token_family(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.validate_session_token_family(TEXT) TO spareparts_app;
