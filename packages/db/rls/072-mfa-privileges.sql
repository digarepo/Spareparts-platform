-- 072: MFA lifecycle privileges.
--
-- mfa_enrollments and mfa_recovery_codes are privilege-protected security
-- artifacts: they are reachable only by the application role through
-- credential-scoped queries. No tenant or platform RLS context applies;
-- the tables are never exposed to scoped roles. Recovery-code rows are
-- hash-only; consumed codes are marked used_at rather than deleted to keep
-- verification history.

GRANT SELECT, INSERT, UPDATE, DELETE ON "mfa_enrollments" TO spareparts_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "mfa_recovery_codes" TO spareparts_app;
