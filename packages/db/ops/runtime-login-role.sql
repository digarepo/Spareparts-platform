-- Application runtime login role provisioning (DEP154 alignment).
--
-- The deployment architecture separates database principals:
--   * migration/provisioning connection — privileged, owns schema, applies
--     migrations and RLS files, never used by the running application;
--   * runtime login role — least-privileged, member of the NOLOGIN group
--     role `spareparts_app` (created by rls/033), carries no owner bypass
--     and no RLS bypass, used by the running API.
--
-- This is not optional: PostgreSQL superusers and table owners bypass row
-- level security. An API connecting with the provisioning principal silently
-- defeats every tenant-isolation policy while appearing healthy.
--
-- Idempotent. Apply with the privileged provisioning connection:
--   psql "$PROVISIONING_DATABASE_URL" \
--     -v app_db_password="$APP_DB_PASSWORD" \
--     -f packages/db/ops/runtime-login-role.sql
-- The password is refreshed on every run, which is also the rotation path.
--
-- The grant surface mirrors tooling/provision-test-database.mjs minus its
-- test-only DELETE escalation (test fixture cleanup). Group membership in
-- spareparts_app carries the RLS-file DML grants; schema and sequence usage
-- are explicit because they are environment concerns rather than policy.

-- The password arrives pre-substituted (see DIGA-RUNBOOK.md) or via psql
-- -v app_db_password=... for interactive use. This guard fails loudly when
-- neither happened, instead of setting a literal-password disaster.
SELECT 1 / (length(:'app_db_password') > 0)::int AS app_db_password_present;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'spareparts_app_login') THEN
    CREATE ROLE spareparts_app_login LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
END
$$;

ALTER ROLE spareparts_app_login
  WITH LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE
  PASSWORD :'app_db_password';

-- Membership in the NOLOGIN group role holding the RLS-file DML grants.
GRANT spareparts_app TO spareparts_app_login;

-- Environment surface: schema visibility and sequence usage. Mirrors the
-- proven test-database provisioning; the app must not depend on PUBLIC
-- schema defaults surviving future hardening.
GRANT USAGE ON SCHEMA public TO spareparts_app_login;

DO $$
DECLARE
  seq RECORD;
BEGIN
  FOR seq IN
    SELECT sequencename FROM pg_sequences WHERE schemaname = 'public'
  LOOP
    EXECUTE format('GRANT USAGE ON SEQUENCE %I TO spareparts_app_login', seq.sequencename);
  END LOOP;
END
$$;
