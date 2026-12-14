-- Tenant compliance documents are private merchant licensing evidence.
-- Tenants manage their own documents; platform authority reads them for
-- licensing verification review. Objects themselves never use the public
-- product-media serving posture.

ALTER TABLE "tenant_compliance_documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenant_compliance_documents" FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON "tenant_compliance_documents" TO spareparts_app;

DROP POLICY IF EXISTS "tenant_compliance_documents_tenant_select" ON "tenant_compliance_documents";
CREATE POLICY "tenant_compliance_documents_tenant_select" ON "tenant_compliance_documents"
FOR SELECT
USING (
  "tenant_id" = app.current_tenant_id()
  AND app.current_actor_kind() = 'tenant'
);

DROP POLICY IF EXISTS "tenant_compliance_documents_platform_select" ON "tenant_compliance_documents";
CREATE POLICY "tenant_compliance_documents_platform_select" ON "tenant_compliance_documents"
FOR SELECT
USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS "tenant_compliance_documents_insert" ON "tenant_compliance_documents";
CREATE POLICY "tenant_compliance_documents_insert" ON "tenant_compliance_documents"
FOR INSERT
WITH CHECK (
  app.current_actor_kind() = 'tenant'
  AND "tenant_id" = app.current_tenant_id()
);

DROP POLICY IF EXISTS "tenant_compliance_documents_update" ON "tenant_compliance_documents";
CREATE POLICY "tenant_compliance_documents_update" ON "tenant_compliance_documents"
FOR UPDATE
USING (
  app.current_actor_kind() = 'tenant'
  AND "tenant_id" = app.current_tenant_id()
)
WITH CHECK (
  app.current_actor_kind() = 'tenant'
  AND "tenant_id" = app.current_tenant_id()
);
