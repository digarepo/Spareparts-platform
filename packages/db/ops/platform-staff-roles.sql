-- Platform staff role taxonomy provisioning.
-- Source: docs/architecture/staff-identity-and-access.md section 7.
-- Self-contained: provisions the complete canonical platform permission
-- catalog, the five platform roles, and every role-to-permission mapping in
-- a single transaction. Idempotent: safe to run repeatedly; only inserts
-- missing rows and never removes existing grants.
-- Fails closed: the transaction aborts if any canonical permission is
-- missing, incorrectly scoped, or carries an incompatible action
-- classification; if canonical grants cannot be established; or if any
-- platform role holds a grant outside the platform scope. Platform-scoped
-- grants outside the canonical matrix are reported by exact
-- role/permission pair (WARNING) and preserved, never silently deleted.
-- Apply with a privileged (provisioning) principal, never the app role:
--   psql "$DATABASE_URL" -f packages/db/ops/platform-staff-roles.sql

BEGIN;

-- Complete canonical platform permission catalog (26 codes). Scope-composite
-- identity: (code, scopeCode). Tenant-scope permissions with identical code
-- strings are intentionally separate rows, provisioned by
-- tenant-staff-roles.sql. The catalog is staged once in a temporary table so
-- the insert and the post-insert validation share one source of truth.
CREATE TEMPORARY TABLE expected_catalog (code text PRIMARY KEY, expected_action text, description text) ON COMMIT DROP;
INSERT INTO expected_catalog (code, expected_action, description) VALUES
  ('view:dashboard', 'view', 'View platform dashboard overview'),
  ('view:tenants', 'view', 'View tenant registry and tenant details'),
  ('act:tenants', 'act', 'Perform tenant lifecycle actions'),
  ('view:staff', 'view', 'View platform staff directory and details'),
  ('act:staff', 'act', 'Invite, role, and manage platform staff lifecycle'),
  ('view:roles', 'view', 'View platform roles and permission reference'),
  ('view:audit', 'view', 'View the platform audit explorer feed'),
  ('act:audit', 'act', 'Save audit views and perform bounded audit exports'),
  ('view:policies', 'view', 'View platform operational policies'),
  ('act:policies', 'act', 'Govern platform operational policy deployments'),
  ('view:payments', 'view', 'View platform payment aggregates'),
  ('view:payment-events', 'view', 'View platform payment event list'),
  ('view:payment-event-detail', 'view', 'View platform payment event detail'),
  ('view:search-governance', 'view', 'View search governance configuration and index status'),
  ('act:search-governance', 'act', 'Mutate search governance configuration and run reindex'),
  ('view:system-health', 'view', 'View platform system health'),
  ('view:order-event-operations', 'view', 'View durable order-event delivery operations'),
  ('act:order-event-replay', 'act', 'Replay dead-letter order-event deliveries with audit'),
  ('view:fulfillment', 'view', 'Read-only cross-tenant fulfillment and shipment observability'),
  ('view:fitment-reference', 'view', 'View shared vehicle reference definitions (Domain AO)'),
  ('act:fitment-reference', 'act', 'Create and refine shared vehicle reference definitions (Domain AO)'),
  ('view:profile', 'view', 'View own staff profile'),
  ('act:profile', 'act', 'Edit own staff profile'),
  ('act:support-tools', 'act', 'Bounded staff assist actions: revoke sessions, reset password, reset MFA'),
  ('view:catalog-reference', 'view', 'View shared hierarchical product categories (Domain I)'),
  ('act:catalog-reference', 'act', 'Create, refine and deactivate shared hierarchical product categories (Domain I)');

INSERT INTO "Permission" (code, "scopeCode", action, description, "createdAt", "updatedAt")
SELECT c.code, 'platform', c.expected_action, c.description, now(), now()
  FROM expected_catalog c
ON CONFLICT (code, "scopeCode") DO NOTHING;

-- ON CONFLICT DO NOTHING preserves any pre-existing row untouched, including
-- one whose authorization-relevant fields contradict the canonical catalog.
-- The action classification drives the view/act enforcement split, so a
-- conflicting existing definition is a provisioning failure, not a skippable
-- difference. Descriptions are documentation only and are not enforced here.
DO $$
DECLARE incompatible text;
BEGIN
  SELECT string_agg(
      p.code || ' [action=' || p.action || ', canonical=' || c.expected_action || ']',
      ', ' ORDER BY p.code)
    INTO incompatible
    FROM "Permission" p
    JOIN expected_catalog c ON c.code = p.code
   WHERE p."scopeCode" = 'platform'
     AND p.action <> c.expected_action;

  IF incompatible IS NOT NULL THEN
    RAISE EXCEPTION 'platform provisioning: existing Permission definitions have incompatible action classifications: %. Reconcile the conflicting rows manually before rerunning; this file never mutates existing definitions.', incompatible;
  END IF;
END $$;

-- Role display names and descriptions are canonical taxonomy documentation,
-- not authorization data, so they are corrected on conflict: an earlier
-- revision described platform_support as mutation-free even though
-- act:support-tools performs bounded mutations, and already-provisioned
-- databases must not retain the misleading text.
INSERT INTO "Role" (code, "scopeCode", name, description, "createdAt", "updatedAt") VALUES
  ('platform_admin', 'platform', 'Platform Admin',
   'Full platform control; assign sparingly.', now(), now()),
  ('platform_auditor', 'platform', 'Platform Auditor',
   'Compliance review: read access plus bounded audit export.', now(), now()),
  ('platform_support', 'platform', 'Platform Support',
   'Tenant and user support: read-only diagnostic access plus bounded staff-assist mutations (session revoke, password reset, MFA reset) on exactly three endpoints. No invite, role, status, audit, or export capability.', now(), now()),
  ('platform_operations', 'platform', 'Platform Operations',
   'Day-to-day operations: tenant lifecycle and search governance actions.', now(), now()),
  ('platform_security_admin', 'platform', 'Platform Security Admin',
   'Access governance only: staff lifecycle, roles, and audit export.', now(), now())
ON CONFLICT (code) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  "updatedAt" = now();

-- Canonical role-to-permission matrix. platform_admin receives every
-- catalog permission explicitly (staff-identity-and-access.md: "all view:*
-- + all act:*"); no wildcard selector is used, so permissions added to the
-- catalog later must be granted deliberately.
CREATE TEMPORARY TABLE expected_grants (role_code text, permission_code text, PRIMARY KEY (role_code, permission_code)) ON COMMIT DROP;
INSERT INTO expected_grants (role_code, permission_code) VALUES
  -- platform_admin: full platform control (all 26 catalog codes).
  ('platform_admin', 'view:dashboard'),
  ('platform_admin', 'view:tenants'),
  ('platform_admin', 'act:tenants'),
  ('platform_admin', 'view:staff'),
  ('platform_admin', 'act:staff'),
  ('platform_admin', 'view:roles'),
  ('platform_admin', 'view:audit'),
  ('platform_admin', 'act:audit'),
  ('platform_admin', 'view:policies'),
  ('platform_admin', 'act:policies'),
  ('platform_admin', 'view:payments'),
  ('platform_admin', 'view:payment-events'),
  ('platform_admin', 'view:payment-event-detail'),
  ('platform_admin', 'view:search-governance'),
  ('platform_admin', 'act:search-governance'),
  ('platform_admin', 'view:system-health'),
  ('platform_admin', 'view:order-event-operations'),
  ('platform_admin', 'act:order-event-replay'),
  ('platform_admin', 'view:fulfillment'),
  ('platform_admin', 'view:fitment-reference'),
  ('platform_admin', 'act:fitment-reference'),
  ('platform_admin', 'view:catalog-reference'),
  ('platform_admin', 'act:catalog-reference'),
  ('platform_admin', 'act:support-tools'),
  ('platform_admin', 'view:profile'),
  ('platform_admin', 'act:profile'),
  -- Auditor: full read surface plus export for compliance reviews.
  ('platform_auditor', 'view:dashboard'),
  ('platform_auditor', 'view:tenants'),
  ('platform_auditor', 'view:staff'),
  ('platform_auditor', 'view:roles'),
  ('platform_auditor', 'view:audit'),
  ('platform_auditor', 'view:policies'),
  ('platform_auditor', 'view:payments'),
  ('platform_auditor', 'view:payment-events'),
  ('platform_auditor', 'view:payment-event-detail'),
  ('platform_auditor', 'view:search-governance'),
  ('platform_auditor', 'view:system-health'),
  ('platform_auditor', 'view:order-event-operations'),
  ('platform_auditor', 'view:fulfillment'),
  ('platform_auditor', 'act:audit'),
  ('platform_auditor', 'view:fitment-reference'),
  ('platform_auditor', 'view:catalog-reference'),
  ('platform_auditor', 'view:profile'),
  ('platform_auditor', 'act:profile'),
  -- Support: observability plus bounded assist actions (session revoke,
  -- password reset, MFA reset). No audit, no event detail, no governance.
  ('platform_support', 'view:dashboard'),
  ('platform_support', 'view:tenants'),
  ('platform_support', 'view:staff'),
  ('platform_support', 'view:payments'),
  ('platform_support', 'view:payment-events'),
  ('platform_support', 'view:system-health'),
  ('platform_support', 'view:order-event-operations'),
  ('platform_support', 'view:fulfillment'),
  ('platform_support', 'act:support-tools'),
  ('platform_support', 'view:profile'),
  ('platform_support', 'act:profile'),
  -- Operations: tenant lifecycle and search governance, vehicle reference
  -- maintenance; not staff governance or audit.
  ('platform_operations', 'view:dashboard'),
  ('platform_operations', 'view:tenants'),
  ('platform_operations', 'view:staff'),
  ('platform_operations', 'view:policies'),
  ('platform_operations', 'view:search-governance'),
  ('platform_operations', 'view:system-health'),
  ('platform_operations', 'view:order-event-operations'),
  ('platform_operations', 'act:order-event-replay'),
  ('platform_operations', 'act:tenants'),
  ('platform_operations', 'act:search-governance'),
  ('platform_operations', 'view:fitment-reference'),
  ('platform_operations', 'act:fitment-reference'),
  ('platform_operations', 'view:catalog-reference'),
  ('platform_operations', 'act:catalog-reference'),
  ('platform_operations', 'view:profile'),
  ('platform_operations', 'act:profile'),
  -- Security admin: access governance and audit export only.
  ('platform_security_admin', 'view:dashboard'),
  ('platform_security_admin', 'view:staff'),
  ('platform_security_admin', 'view:roles'),
  ('platform_security_admin', 'view:audit'),
  ('platform_security_admin', 'act:staff'),
  ('platform_security_admin', 'act:audit'),
  ('platform_security_admin', 'view:profile'),
  ('platform_security_admin', 'act:profile');

-- Fail the transaction if the canonical matrix references a permission or
-- role that does not exist in the platform scope.
DO $$
DECLARE missing text;
BEGIN
  SELECT string_agg(g.permission_code, ', ' ORDER BY g.permission_code)
    INTO missing
    FROM (SELECT DISTINCT permission_code FROM expected_grants) g
    LEFT JOIN "Permission" p
      ON p.code = g.permission_code AND p."scopeCode" = 'platform'
   WHERE p.code IS NULL;
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'platform provisioning: missing Permission definitions: %', missing;
  END IF;

  SELECT string_agg(g.role_code, ', ' ORDER BY g.role_code)
    INTO missing
    FROM (SELECT DISTINCT role_code FROM expected_grants) g
    LEFT JOIN "Role" r
      ON r.code = g.role_code AND r."scopeCode" = 'platform'
   WHERE r.code IS NULL;
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'platform provisioning: missing Role definitions: %', missing;
  END IF;
END $$;

-- Role grants. RolePermission.id is a ULID; derive deterministic ids from
-- role and permission codes so reruns conflict cleanly.
INSERT INTO "RolePermission" (id, "roleCode", "permissionCode", "permissionScopeCode", reason)
SELECT
  'rp_' || substr(md5(g.role_code || ':' || g.permission_code), 1, 24),
  g.role_code,
  g.permission_code,
  'platform',
  'Role taxonomy provisioning (staff-identity-and-access.md)'
FROM expected_grants g
ON CONFLICT ("roleCode", "permissionCode", "permissionScopeCode") DO NOTHING;

-- Fail the transaction if any canonical grant is still missing after the
-- insert (for example, a grant pointing at a mis-scoped existing row).
DO $$
DECLARE missing text;
BEGIN
  SELECT string_agg(g.role_code || ' -> ' || g.permission_code, ', ' ORDER BY g.role_code || ' -> ' || g.permission_code)
    INTO missing
    FROM expected_grants g
    LEFT JOIN "RolePermission" rp
      ON rp."roleCode" = g.role_code
     AND rp."permissionCode" = g.permission_code
     AND rp."permissionScopeCode" = 'platform'
   WHERE rp."roleCode" IS NULL;
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'platform provisioning: canonical grants not established: %', missing;
  END IF;
END $$;

-- Cross-scope validation. Platform roles must hold platform-scoped grants
-- only; no legitimate requirement for a cross-scope platform-role grant is
-- documented anywhere in the taxonomy. A platform role holding a grant in
-- any other scope is a provisioning failure: the transaction aborts with
-- the exact offending rows so the operator can reconcile them manually.
-- Aborting never deletes or mutates the pre-existing rows; they are
-- preserved exactly as found, in place, for review.
DO $$
DECLARE details text;
BEGIN
  SELECT string_agg(
      rp."roleCode" || ' -> ' || rp."permissionCode" || ' [scope=' || rp."permissionScopeCode" || ']',
      ', ' ORDER BY rp."roleCode", rp."permissionCode")
    INTO details
    FROM "RolePermission" rp
   WHERE rp."roleCode" IN
     ('platform_admin','platform_auditor','platform_support','platform_operations','platform_security_admin')
     AND rp."permissionScopeCode" <> 'platform';
  IF details IS NOT NULL THEN
    RAISE EXCEPTION 'platform provisioning: cross-scope platform-role grants found: %. Platform roles may only hold platform-scoped grants. Reconcile these rows manually before rerunning; this file never mutates existing grants.', details;
  END IF;
END $$;

-- Unexpected platform-scoped grants (outside the canonical matrix) may be
-- legitimate per-deployment customization. They are reported for operator
-- review by exact role/permission pair and preserved, never silently
-- deleted. Because the canonical-grant check above is fatal, the matrix is
-- guaranteed complete when this warning is emitted.
DO $$
DECLARE details text;
BEGIN
  SELECT string_agg(
      rp."roleCode" || ' -> ' || rp."permissionCode",
      ', ' ORDER BY rp."roleCode", rp."permissionCode")
    INTO details
    FROM "RolePermission" rp
    LEFT JOIN expected_grants g
      ON g.role_code = rp."roleCode" AND g.permission_code = rp."permissionCode"
   WHERE g.role_code IS NULL
     AND rp."roleCode" IN
       ('platform_admin','platform_auditor','platform_support','platform_operations','platform_security_admin')
     AND rp."permissionScopeCode" = 'platform';
  IF details IS NOT NULL THEN
    RAISE WARNING 'platform provisioning: unexpected platform-role grants outside the canonical matrix (preserved, operator review required): %', details;
  END IF;
END $$;

COMMIT;
