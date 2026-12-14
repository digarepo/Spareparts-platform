-- RLS-93: Search projection outbox policies (Domain U)
--
-- Access patterns:
--   - search_projection_queue is the transactional outbox for incremental
--     search indexing. Catalog and fitment mutations enqueue affected
--     products inside their own transactions, so tenant actors need
--     INSERT/UPDATE (upsert) restricted to their own tenant rows. Platform
--     actors govern search and may enqueue or drain across tenants; the
--     advisory-locked sync sweep runs under the internal system actor.
--   - No actor reads queue rows for application surfaces: the table is
--     operational plumbing, not evidence. Platform SELECT is granted for
--     operational inspection only.
--   - DELETE is system-only: only the sweep (and governed reindex cleanup,
--     which runs its own internal context) removes processed rows.
--
-- Rows carry product ids and trigger kinds only — no payload — so the
-- isolation boundary is the tenant claim on enqueue, not secrecy.

BEGIN;

ALTER TABLE "search_projection_queue" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "search_projection_queue" FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON "search_projection_queue" TO spareparts_app;

-- tenant actors enqueue and refresh their own outbox rows; SELECT is
-- required for the upsert RETURNING projection, not for app surfaces
DROP POLICY IF EXISTS search_projection_queue_tenant_select ON "search_projection_queue";
CREATE POLICY search_projection_queue_tenant_select ON "search_projection_queue"
FOR SELECT
USING (
  app.current_actor_kind() = 'tenant'
  AND tenant_id = app.current_tenant_id()
);

DROP POLICY IF EXISTS search_projection_queue_tenant_insert ON "search_projection_queue";
CREATE POLICY search_projection_queue_tenant_insert ON "search_projection_queue"
FOR INSERT
WITH CHECK (
  app.current_actor_kind() = 'tenant'
  AND tenant_id = app.current_tenant_id()
);

DROP POLICY IF EXISTS search_projection_queue_tenant_update ON "search_projection_queue";
CREATE POLICY search_projection_queue_tenant_update ON "search_projection_queue"
FOR UPDATE
USING (
  app.current_actor_kind() = 'tenant'
  AND tenant_id = app.current_tenant_id()
)
WITH CHECK (
  app.current_actor_kind() = 'tenant'
  AND tenant_id = app.current_tenant_id()
);

-- platform actors govern search indexing across tenants
DROP POLICY IF EXISTS search_projection_queue_platform_select ON "search_projection_queue";
CREATE POLICY search_projection_queue_platform_select ON "search_projection_queue"
FOR SELECT
USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS search_projection_queue_platform_insert ON "search_projection_queue";
CREATE POLICY search_projection_queue_platform_insert ON "search_projection_queue"
FOR INSERT
WITH CHECK (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS search_projection_queue_platform_update ON "search_projection_queue";
CREATE POLICY search_projection_queue_platform_update ON "search_projection_queue"
FOR UPDATE
USING (app.current_actor_kind() = 'platform')
WITH CHECK (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS search_projection_queue_platform_delete ON "search_projection_queue";
CREATE POLICY search_projection_queue_platform_delete ON "search_projection_queue"
FOR DELETE
USING (app.current_actor_kind() = 'platform');

-- the sync sweep and governed reindex cleanup run as the internal system actor
DROP POLICY IF EXISTS search_projection_queue_system_all ON "search_projection_queue";
CREATE POLICY search_projection_queue_system_all ON "search_projection_queue"
FOR ALL
USING (app.current_actor_kind() = 'system')
WITH CHECK (app.current_actor_kind() = 'system');

COMMIT;
