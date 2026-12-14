-- MFA artifacts are managed by the application role only. Enrollments and
-- recovery codes are never subject to tenant context; they remain
-- privilege-protected from cross-scope reads.
GRANT SELECT, INSERT, UPDATE, DELETE ON "mfa_enrollments" TO spareparts_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "mfa_recovery_codes" TO spareparts_app;
