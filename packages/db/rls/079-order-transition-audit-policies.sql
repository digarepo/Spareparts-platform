-- Order transition audit rows are append-only tenant-scoped governance evidence.
-- Tenants may read their own rows. Inserts are permitted for the owning tenant
-- or platform/system authority; updates and deletes are rejected by trigger.

ALTER TABLE "OrderTransitionAudit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OrderTransitionAudit" FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT ON "OrderTransitionAudit" TO spareparts_app;

DROP POLICY IF EXISTS "tenant_order_transition_audit_select" ON "OrderTransitionAudit";
CREATE POLICY "tenant_order_transition_audit_select" ON "OrderTransitionAudit"
FOR SELECT
USING (
  "tenantId" = app.current_tenant_id()
  AND app.current_actor_kind() = 'tenant'
);

DROP POLICY IF EXISTS "platform_order_transition_audit_select" ON "OrderTransitionAudit";
CREATE POLICY "platform_order_transition_audit_select" ON "OrderTransitionAudit"
FOR SELECT
USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS "tenant_order_transition_audit_insert" ON "OrderTransitionAudit";
CREATE POLICY "tenant_order_transition_audit_insert" ON "OrderTransitionAudit"
FOR INSERT
WITH CHECK (
  (
    app.current_actor_kind() = 'tenant'
    AND "tenantId" = app.current_tenant_id()
  )
  OR app.current_actor_kind() = 'platform'
);

CREATE OR REPLACE FUNCTION app.reject_order_transition_audit_mutation() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'order transition audit rows are immutable';
END;
$$;

DROP TRIGGER IF EXISTS order_transition_audit_reject_mutation ON "OrderTransitionAudit";
CREATE TRIGGER order_transition_audit_reject_mutation
  BEFORE UPDATE OR DELETE ON "OrderTransitionAudit"
  FOR EACH ROW EXECUTE FUNCTION app.reject_order_transition_audit_mutation();

REVOKE ALL ON FUNCTION app.reject_order_transition_audit_mutation() FROM PUBLIC;
