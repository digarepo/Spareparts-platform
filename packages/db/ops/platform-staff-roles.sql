-- Platform staff role taxonomy provisioning.
-- Source: docs/architecture/staff-identity-and-access.md section 7.
-- Idempotent: safe to run repeatedly; only inserts missing rows.
-- Apply with a privileged (provisioning) principal, never the app role:
--   psql "$DATABASE_URL" -f packages/db/ops/platform-staff-roles.sql

BEGIN;

-- Personal-surface permissions; granted to every platform role so all staff
-- accounts can read and maintain their own profile.
INSERT INTO "Permission" (code, "scopeCode", action, description, "createdAt", "updatedAt") VALUES
  ('view:profile', 'platform', 'view', 'View own staff profile', now(), now()),
  ('act:profile', 'platform', 'act', 'Edit own staff profile', now(), now()),
  ('act:support-tools', 'platform', 'act',
   'Bounded staff assist actions: revoke sessions, reset password, reset MFA', now(), now()),
  ('view:fulfillment', 'platform', 'view',
   'Read-only cross-tenant fulfillment and shipment observability', now(), now()),
  ('view:fitment-reference', 'platform', 'view',
   'View shared vehicle reference definitions (Domain AO)', now(), now()),
  ('act:fitment-reference', 'platform', 'act',
   'Create and refine shared vehicle reference definitions (Domain AO)', now(), now()),
  ('view:dashboard', 'platform', 'view', 'Platform dashboard aggregate observability', now(), now()),
  ('view:tenants', 'platform', 'view', 'Tenant list and detail observability', now(), now()),
  ('act:tenants', 'platform', 'act',
   'Tenant lifecycle governance: approval, suspension, and status transitions', now(), now()),
  ('view:staff', 'platform', 'view', 'Staff account list and detail observability', now(), now()),
  ('act:staff', 'platform', 'act',
   'Staff lifecycle and access governance: invites, roles, status, credential resets', now(), now()),
  ('view:roles', 'platform', 'view', 'Role taxonomy observability', now(), now()),
  ('view:audit', 'platform', 'view', 'Audit explorer reads across normalized audit sources', now(), now()),
  ('act:audit', 'platform', 'act', 'Audit saved views and bounded exports', now(), now()),
  ('view:policies', 'platform', 'view', 'Operational policy catalog reads', now(), now()),
  ('view:payments', 'platform', 'view', 'Payment aggregate observability', now(), now()),
  ('view:payment-events', 'platform', 'view', 'Payment event list observability', now(), now()),
  ('view:payment-event-detail', 'platform', 'view',
   'Payment event drilldown observability', now(), now()),
  ('view:search-governance', 'platform', 'view', 'Search governance reads', now(), now()),
  ('act:search-governance', 'platform', 'act',
   'Search relevance configuration and reindex governance', now(), now()),
  ('view:system-health', 'platform', 'view', 'System health and dependency observability', now(), now()),
  ('view:catalog-reference', 'platform', 'view',
   'View shared hierarchical product categories (Domain I)', now(), now()),
  ('act:catalog-reference', 'platform', 'act',
   'Create, refine and deactivate shared hierarchical product categories (Domain I)', now(), now())
ON CONFLICT (code, "scopeCode") DO NOTHING;

INSERT INTO "Role" (code, "scopeCode", name, description, "createdAt", "updatedAt") VALUES
  ('platform_admin', 'platform', 'Platform Admin',
   'Full platform control; assign sparingly.', now(), now()),
  ('platform_auditor', 'platform', 'Platform Auditor',
   'Compliance review: read access plus bounded audit export.', now(), now()),
  ('platform_support', 'platform', 'Platform Support',
   'Tenant and user support: read-only diagnostic access, no exports or mutations.', now(), now()),
  ('platform_operations', 'platform', 'Platform Operations',
   'Day-to-day operations: tenant lifecycle and search governance actions.', now(), now()),
  ('platform_security_admin', 'platform', 'Platform Security Admin',
   'Access governance only: staff lifecycle, roles, and audit export.', now(), now())
ON CONFLICT (code) DO NOTHING;

-- Role grants. RolePermission.id is a ULID; derive deterministic ids from
-- role and permission codes so reruns conflict cleanly.
WITH grants(role_code, permission_code) AS (
  VALUES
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
    ('platform_auditor', 'view:fulfillment'),
    ('platform_auditor', 'act:audit'),
    -- Support: observability plus bounded assist actions (session revoke,
    -- password reset, MFA reset). No audit, no event detail, no governance.
    ('platform_support', 'view:dashboard'),
    ('platform_support', 'view:tenants'),
    ('platform_support', 'view:staff'),
    ('platform_support', 'view:payments'),
    ('platform_support', 'view:payment-events'),
    ('platform_support', 'view:system-health'),
    ('platform_support', 'view:fulfillment'),
    ('platform_support', 'act:support-tools'),
    -- Operations: tenant lifecycle and search governance, not staff or audit.
    ('platform_operations', 'view:dashboard'),
    ('platform_operations', 'view:tenants'),
    ('platform_operations', 'view:staff'),
    ('platform_operations', 'view:policies'),
    ('platform_operations', 'view:search-governance'),
    ('platform_operations', 'view:system-health'),
    ('platform_operations', 'act:tenants'),
    ('platform_operations', 'act:search-governance'),
    -- Vehicle reference governance: operations maintains definitions,
    -- admin retains full control, auditor reads for compliance review.
    ('platform_operations', 'view:fitment-reference'),
    ('platform_operations', 'act:fitment-reference'),
    ('platform_admin', 'view:fitment-reference'),
    ('platform_admin', 'act:fitment-reference'),
    ('platform_auditor', 'view:fitment-reference'),
    -- Shared category governance follows the vehicle reference pattern:
    -- operations maintains structure, admin retains full control, auditor reads.
    ('platform_operations', 'view:catalog-reference'),
    ('platform_operations', 'act:catalog-reference'),
    ('platform_admin', 'view:catalog-reference'),
    ('platform_admin', 'act:catalog-reference'),
    ('platform_auditor', 'view:catalog-reference'),
    ('platform_admin', 'act:support-tools'),
    -- Personal profile surfaces for every platform role.
    ('platform_admin', 'view:profile'),
    ('platform_admin', 'act:profile'),
    ('platform_auditor', 'view:profile'),
    ('platform_auditor', 'act:profile'),
    ('platform_support', 'view:profile'),
    ('platform_support', 'act:profile'),
    ('platform_operations', 'view:profile'),
    ('platform_operations', 'act:profile'),
    ('platform_security_admin', 'view:profile'),
    ('platform_security_admin', 'act:profile'),
    -- Security admin: access governance and audit export only.
    ('platform_security_admin', 'view:dashboard'),
    ('platform_security_admin', 'view:staff'),
    ('platform_security_admin', 'view:roles'),
    ('platform_security_admin', 'view:audit'),
    ('platform_security_admin', 'act:staff'),
    ('platform_security_admin', 'act:audit')
)
INSERT INTO "RolePermission" (id, "roleCode", "permissionCode", "permissionScopeCode", reason)
SELECT
  'rp_' || substr(md5(g.role_code || ':' || g.permission_code), 1, 24),
  g.role_code,
  g.permission_code,
  r."scopeCode",
  'Role taxonomy provisioning (staff-identity-and-access.md)'
FROM grants g
JOIN "Role" r ON r.code = g.role_code
JOIN "Permission" p ON p.code = g.permission_code
ON CONFLICT ("roleCode", "permissionCode", "permissionScopeCode") DO NOTHING;

COMMIT;
