-- Password history privileges.
--
-- password_histories stores credential hashes only (never plaintext). The
-- application group role needs INSERT (record the retired hash) and SELECT
-- (verify candidate passwords against prior hashes). UPDATE and DELETE are
-- intentionally withheld: history is append-only so a compromised app role
-- cannot erase reuse evidence.
--
-- Like "PasswordCredential" the table carries no row policies; protection is
-- by privilege plus the fact that nothing reads it across identities.

BEGIN;

GRANT SELECT, INSERT ON "password_histories" TO spareparts_app;

COMMIT;
