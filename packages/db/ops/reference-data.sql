-- Deployment reference data provisioning (DEP154 gap closure).
--
-- Product/Cart/Order statuses are foreign-keyed reference rows: the catalog,
-- cart and checkout chains are non-functional without them. They are static
-- operational vocabulary, not business data, and they are NOT development
-- seeds — the development seed (packages/db/src/seed) is explicitly scoped
-- to development/test administration and refuses production-shaped targets
-- by design. Until this file existed, no production-sanctioned provisioning
-- path for these rows existed at all (audit finding 2026-12-12).
--
-- The row content mirrors packages/db/src/seed/seed.ts exactly and must not
-- diverge: the development fixture seeder validates the published-product
-- lookup policy against these values and refuses to overwrite divergence.
-- Idempotent via ON CONFLICT (code) DO NOTHING. Apply with the privileged
-- provisioning connection in the same phase as the role taxonomy:
--   psql / prisma db execute --file ops/reference-data.sql

INSERT INTO "ProductStatus" (code, label, "isPublic", "isOrderable", "createdAt", "updatedAt")
VALUES
  ('draft', 'Draft', false, false, now(), now()),
  ('published', 'Published', true, true, now(), now()),
  ('inactive', 'Inactive', false, false, now(), now())
ON CONFLICT (code) DO NOTHING;

INSERT INTO "CartStatus" (code, label, "isModifiable", "isConvertible", "isDeleted", "sortOrder", "createdAt", "updatedAt")
VALUES
  ('active', 'active', true, true, false, 0, now(), now()),
  ('converted', 'converted', false, false, false, 1, now(), now()),
  ('expired', 'expired', false, false, false, 2, now(), now()),
  ('abandoned', 'abandoned', false, false, false, 3, now(), now()),
  ('deleted', 'deleted', false, false, true, 4, now(), now())
ON CONFLICT (code) DO NOTHING;

-- Blueprint Domain N section 6 authoritative vocabulary: in_progress,
-- completed and failed are the canonical execution and terminal states.
-- The legacy processing/delivered rows predate the blueprint alignment and
-- remain as inert reference rows in already-provisioned databases; nothing
-- references them and the order state machine never targets them.
INSERT INTO "OrderStatus" (code, label, "isModifiable", "isTerminal", "allowsAddressUpdates", "sortOrder", "createdAt", "updatedAt")
VALUES
  ('pending', 'pending', true, false, true, 0, now(), now()),
  ('confirmed', 'confirmed', true, false, true, 1, now(), now()),
  ('processing', 'processing', false, false, false, 2, now(), now()),
  ('in_progress', 'in_progress', true, false, false, 2, now(), now()),
  ('shipped', 'shipped', false, false, false, 3, now(), now()),
  ('delivered', 'delivered', false, true, false, 4, now(), now()),
  ('completed', 'completed', false, true, false, 4, now(), now()),
  ('cancelled', 'cancelled', false, true, false, 5, now(), now()),
  ('failed', 'failed', true, false, false, 6, now(), now())
ON CONFLICT (code) DO NOTHING;
