-- Abandoned compliance upload reaper access (internal system actor).
-- The bounded retention sweep runs cross-tenant under actor_kind 'system',
-- mirroring the search-projection queue precedent. The policy admits only
-- rows still in pending_upload — the reaper can never read or mutate
-- submitted evidence, only incomplete uploads it is responsible for
-- reaping. Tenant and platform policies in
-- 081-tenant-compliance-document-policies.sql remain the only data-access
-- paths for real actors.

BEGIN;

DROP POLICY IF EXISTS tenant_compliance_documents_system_reap_select ON "tenant_compliance_documents";
CREATE POLICY tenant_compliance_documents_system_reap_select ON "tenant_compliance_documents"
FOR SELECT
USING (
  app.current_actor_kind() = 'system'
  AND status = 'pending_upload'
);

DROP POLICY IF EXISTS tenant_compliance_documents_system_reap_update ON "tenant_compliance_documents";
CREATE POLICY tenant_compliance_documents_system_reap_update ON "tenant_compliance_documents"
FOR UPDATE
USING (
  app.current_actor_kind() = 'system'
  AND status = 'pending_upload'
)
WITH CHECK (
  app.current_actor_kind() = 'system'
);

COMMIT;
