-- Tenant staff role taxonomy provisioning.
-- Source: docs/architecture/staff-identity-and-access.md section 7 (tenant extension).
-- Industry alignment (Amazon Seller Central, Shopify, Flipkart Seller Hub):
--   - owner as protected bootstrap identity with full control
--   - predefined job-function roles rather than blank-slate custom roles
--   - two permission levels per resource (view/act, matching Amazon View / View & Edit)
--   - fraud-prevention split: operations staff never mutate catalog content,
--     pricing, or stock counts (Flipkart operations-manager precedent)
-- Idempotent: safe to run repeatedly; only inserts missing rows.
-- Apply with a privileged (provisioning) principal, never the app role:
--   psql "$DATABASE_URL" -f packages/db/ops/tenant-staff-roles.sql

BEGIN;

-- Personal-surface permissions granted to every tenant role.
INSERT INTO "Permission" (code, "scopeCode", action, description, "createdAt", "updatedAt") VALUES
  ('view:profile', 'tenant', 'view', 'View own staff profile', now(), now()),
  ('act:profile', 'tenant', 'act', 'Edit own staff profile', now(), now()),
  ('view:dashboard', 'tenant', 'view', 'View tenant dashboard overview', now(), now()),
  ('view:catalog', 'tenant', 'view', 'View tenant product catalog', now(), now()),
  ('act:catalog', 'tenant', 'act', 'Create and edit tenant product listings and pricing', now(), now()),
  ('view:inventory', 'tenant', 'view', 'View tenant stock levels', now(), now()),
  ('act:inventory', 'tenant', 'act', 'Adjust tenant stock levels', now(), now()),
  ('view:orders', 'tenant', 'view', 'View tenant orders', now(), now()),
  ('act:orders', 'tenant', 'act', 'Perform tenant order status actions', now(), now()),
  ('view:fulfillment', 'tenant', 'view', 'View tenant fulfillments and shipments', now(), now()),
  ('act:fulfillment', 'tenant', 'act', 'Create and update tenant fulfillments and shipments', now(), now()),
  ('view:payments', 'tenant', 'view', 'View tenant payment outcomes', now(), now()),
  ('view:collections', 'tenant', 'view', 'View cash-on-delivery collection records', now(), now()),
  ('act:collections', 'tenant', 'act', 'Record cash-on-delivery collections', now(), now()),
  ('act:reverse-collections', 'tenant', 'act', 'Reverse cash-on-delivery collections as governed corrections', now(), now()),
  ('view:staff', 'tenant', 'view', 'View tenant staff directory', now(), now()),
  ('act:staff', 'tenant', 'act', 'Invite, role, and disable tenant staff', now(), now()),
  ('view:settings', 'tenant', 'view', 'View tenant settings', now(), now()),
  ('act:settings', 'tenant', 'act', 'Edit tenant settings', now(), now()),
  ('view:audit', 'tenant', 'view', 'View tenant audit log', now(), now())
ON CONFLICT (code, "scopeCode") DO NOTHING;

-- Fail-closed validation: every tenant permission this file relies on must
-- exist with the canonical action class. A contradictory row aborts the
-- provisioning transaction instead of silently granting the wrong meaning.
CREATE TEMPORARY TABLE expected_tenant_catalog (code text PRIMARY KEY, expected_action text) ON COMMIT DROP;
INSERT INTO expected_tenant_catalog (code, expected_action) VALUES
  ('view:profile','view'),('act:profile','act'),('view:dashboard','view'),
  ('view:catalog','view'),('act:catalog','act'),
  ('view:inventory','view'),('act:inventory','act'),
  ('view:orders','view'),('act:orders','act'),
  ('view:fulfillment','view'),('act:fulfillment','act'),
  ('view:payments','view'),
  ('view:collections','view'),('act:collections','act'),('act:reverse-collections','act'),
  ('view:staff','view'),('act:staff','act'),
  ('view:settings','view'),('act:settings','act'),('view:audit','view');

DO $$
DECLARE bad record;
BEGIN
  SELECT p.code, p.action, c.expected_action INTO bad
  FROM "Permission" p
  JOIN expected_tenant_catalog c ON c.code = p.code
  WHERE p."scopeCode" = 'tenant' AND p.action IS DISTINCT FROM c.expected_action
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'tenant permission % exists with action %, expected % — provisioning aborted',
      bad.code, bad.action, bad.expected_action;
  END IF;
END $$;

INSERT INTO "Role" (code, "scopeCode", name, description, "createdAt", "updatedAt") VALUES
  ('tenant_owner', 'tenant', 'Tenant Owner',
   'Protected bootstrap identity. Full tenant control including staff management; the last owner cannot be demoted or disabled.', now(), now()),
  ('tenant_admin', 'tenant', 'Tenant Administrator',
   'Full operational access including staff management. Assign sparingly.', now(), now()),
  ('tenant_catalog_manager', 'tenant', 'Catalog Manager',
   'Product listings and pricing. Cannot adjust stock or process orders.', now(), now()),
  ('tenant_inventory_manager', 'tenant', 'Inventory Manager',
   'Stock levels and adjustments. Cannot edit listings or pricing.', now(), now()),
  ('tenant_operations', 'tenant', 'Operations Manager',
   'Orders and fulfillment processing. Read-only catalog and inventory; cannot change pricing or stock counts.', now(), now()),
  ('tenant_finance', 'tenant', 'Finance Viewer',
   'Payment outcomes and order visibility. Read-only.', now(), now())
ON CONFLICT (code) DO NOTHING;

-- Role grants. RolePermission.id is a ULID; derive deterministic ids from
-- role and permission codes so reruns conflict cleanly.
WITH grants(role_code, permission_code) AS (
  VALUES
    -- Personal surface and dashboard for every tenant role.
    ('tenant_owner', 'view:profile'),
    ('tenant_owner', 'act:profile'),
    ('tenant_admin', 'view:profile'),
    ('tenant_admin', 'act:profile'),
    ('tenant_catalog_manager', 'view:profile'),
    ('tenant_catalog_manager', 'act:profile'),
    ('tenant_inventory_manager', 'view:profile'),
    ('tenant_inventory_manager', 'act:profile'),
    ('tenant_operations', 'view:profile'),
    ('tenant_operations', 'act:profile'),
    ('tenant_finance', 'view:profile'),
    ('tenant_finance', 'act:profile'),

    -- Owner: full control.
    ('tenant_owner', 'view:dashboard'),
    ('tenant_owner', 'view:catalog'),
    ('tenant_owner', 'act:catalog'),
    ('tenant_owner', 'view:inventory'),
    ('tenant_owner', 'act:inventory'),
    ('tenant_owner', 'view:orders'),
    ('tenant_owner', 'act:orders'),
    ('tenant_owner', 'view:fulfillment'),
    ('tenant_owner', 'act:fulfillment'),
    ('tenant_owner', 'view:payments'),
    ('tenant_owner', 'view:collections'),
    ('tenant_owner', 'act:collections'),
    ('tenant_owner', 'act:reverse-collections'),
    ('tenant_owner', 'view:staff'),
    ('tenant_owner', 'act:staff'),
    ('tenant_owner', 'view:settings'),
    ('tenant_owner', 'act:settings'),
    ('tenant_owner', 'view:audit'),

    -- Admin: same operational breadth as owner. The distinction is
    -- enforcement-level: owners are protected from demotion/disable.
    ('tenant_admin', 'view:dashboard'),
    ('tenant_admin', 'view:catalog'),
    ('tenant_admin', 'act:catalog'),
    ('tenant_admin', 'view:inventory'),
    ('tenant_admin', 'act:inventory'),
    ('tenant_admin', 'view:orders'),
    ('tenant_admin', 'act:orders'),
    ('tenant_admin', 'view:fulfillment'),
    ('tenant_admin', 'act:fulfillment'),
    ('tenant_admin', 'view:payments'),
    ('tenant_admin', 'view:collections'),
    ('tenant_admin', 'act:collections'),
    ('tenant_admin', 'act:reverse-collections'),
    ('tenant_admin', 'view:staff'),
    ('tenant_admin', 'act:staff'),
    ('tenant_admin', 'view:settings'),
    ('tenant_admin', 'act:settings'),
    ('tenant_admin', 'view:audit'),

    -- Catalog manager: listings and pricing; stock and orders read-only context.
    ('tenant_catalog_manager', 'view:dashboard'),
    ('tenant_catalog_manager', 'view:catalog'),
    ('tenant_catalog_manager', 'act:catalog'),
    ('tenant_catalog_manager', 'view:inventory'),
    ('tenant_catalog_manager', 'view:settings'),

    -- Inventory manager: stock control without listing or pricing mutation.
    ('tenant_inventory_manager', 'view:dashboard'),
    ('tenant_inventory_manager', 'view:catalog'),
    ('tenant_inventory_manager', 'view:inventory'),
    ('tenant_inventory_manager', 'act:inventory'),
    ('tenant_inventory_manager', 'view:settings'),

    -- Operations: orders and fulfillment only. Industry fraud-prevention
    -- split: no pricing, listing, or stock-count mutation.
    ('tenant_operations', 'view:dashboard'),
    ('tenant_operations', 'view:catalog'),
    ('tenant_operations', 'view:inventory'),
    ('tenant_operations', 'view:orders'),
    ('tenant_operations', 'act:orders'),
    ('tenant_operations', 'view:fulfillment'),
    ('tenant_operations', 'act:fulfillment'),
    ('tenant_operations', 'view:collections'),
    ('tenant_operations', 'act:collections'),
    ('tenant_operations', 'view:settings'),

    -- Finance: read-only payment outcomes, collections and order context.
    ('tenant_finance', 'view:dashboard'),
    ('tenant_finance', 'view:orders'),
    ('tenant_finance', 'view:payments'),
    ('tenant_finance', 'view:collections'),
    ('tenant_finance', 'view:settings')
)
INSERT INTO "RolePermission" (id, "roleCode", "permissionCode", "permissionScopeCode", reason)
SELECT
  'rp_' || substr(md5('tenant-grant:' || g.role_code || ':' || g.permission_code), 1, 24),
  g.role_code,
  g.permission_code,
  r."scopeCode",
  'Tenant role taxonomy provisioning (staff-identity-and-access.md)'
FROM grants g
JOIN "Role" r ON r.code = g.role_code AND r."scopeCode" = 'tenant'
JOIN "Permission" p ON p.code = g.permission_code AND p."scopeCode" = 'tenant'
ON CONFLICT ("roleCode", "permissionCode", "permissionScopeCode") DO NOTHING;

COMMIT;
