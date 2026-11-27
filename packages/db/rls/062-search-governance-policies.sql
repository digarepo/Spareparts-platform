ALTER TABLE search_index_metadata ENABLE ROW LEVEL SECURITY;
ALTER TABLE search_index_metadata FORCE ROW LEVEL SECURITY;
ALTER TABLE search_relevance_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE search_relevance_config FORCE ROW LEVEL SECURITY;
ALTER TABLE search_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE search_audit_log FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON search_index_metadata TO spareparts_app;
GRANT SELECT, INSERT, UPDATE ON search_relevance_config TO spareparts_app;
GRANT SELECT, INSERT ON search_audit_log TO spareparts_app;

CREATE OR REPLACE FUNCTION app.guard_search_index_metadata_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.index_name IS DISTINCT FROM OLD.index_name
     OR NEW.entity_type IS DISTINCT FROM OLD.entity_type
     OR NEW.version IS DISTINCT FROM OLD.version
     OR NEW.mapping_hash IS DISTINCT FROM OLD.mapping_hash THEN
    RAISE EXCEPTION 'search index identity, version, and mapping hash are immutable';
  END IF;
  IF OLD.rebuild_state = 'ready' AND NEW.rebuild_state = 'building' THEN
    RAISE EXCEPTION 'ready search index metadata cannot return to building';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION app.guard_search_relevance_config_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.reason IS DISTINCT FROM OLD.reason
     OR NEW.scope_type IS DISTINCT FROM OLD.scope_type
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.config_type IS DISTINCT FROM OLD.config_type
     OR NEW.key IS DISTINCT FROM OLD.key
     OR NEW.value IS DISTINCT FROM OLD.value
     OR NEW.version IS DISTINCT FROM OLD.version
     OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'search relevance configuration versions are immutable';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status
     AND NOT (OLD.status = 'active' AND NEW.status = 'superseded') THEN
    RAISE EXCEPTION 'search relevance configuration can only transition active to superseded';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION app.reject_search_audit_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'search audit log entries are immutable';
END;
$$;

DROP TRIGGER IF EXISTS search_index_metadata_guard_update ON search_index_metadata;
CREATE TRIGGER search_index_metadata_guard_update
BEFORE UPDATE ON search_index_metadata
FOR EACH ROW EXECUTE FUNCTION app.guard_search_index_metadata_update();

DROP TRIGGER IF EXISTS search_index_metadata_reject_delete ON search_index_metadata;
CREATE TRIGGER search_index_metadata_reject_delete
BEFORE DELETE ON search_index_metadata
FOR EACH ROW EXECUTE FUNCTION app.reject_search_audit_mutation();

DROP TRIGGER IF EXISTS search_relevance_config_guard_update ON search_relevance_config;
CREATE TRIGGER search_relevance_config_guard_update
BEFORE UPDATE ON search_relevance_config
FOR EACH ROW EXECUTE FUNCTION app.guard_search_relevance_config_update();

DROP TRIGGER IF EXISTS search_relevance_config_reject_delete ON search_relevance_config;
CREATE TRIGGER search_relevance_config_reject_delete
BEFORE DELETE ON search_relevance_config
FOR EACH ROW EXECUTE FUNCTION app.reject_search_audit_mutation();

DROP TRIGGER IF EXISTS search_audit_log_immutable ON search_audit_log;
CREATE TRIGGER search_audit_log_immutable
BEFORE UPDATE OR DELETE ON search_audit_log
FOR EACH ROW EXECUTE FUNCTION app.reject_search_audit_mutation();

DROP POLICY IF EXISTS search_index_metadata_platform_all ON search_index_metadata;
CREATE POLICY search_index_metadata_platform_all ON search_index_metadata
FOR ALL
USING (app.current_actor_kind() = 'platform')
WITH CHECK (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS search_index_metadata_system_all ON search_index_metadata;
CREATE POLICY search_index_metadata_system_all ON search_index_metadata
FOR ALL
USING (app.current_actor_kind() = 'system')
WITH CHECK (app.current_actor_kind() = 'system');

DROP POLICY IF EXISTS search_relevance_config_platform_all ON search_relevance_config;
CREATE POLICY search_relevance_config_platform_all ON search_relevance_config
FOR ALL
USING (app.current_actor_kind() = 'platform')
WITH CHECK (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS search_relevance_config_tenant_select ON search_relevance_config;
CREATE POLICY search_relevance_config_tenant_select ON search_relevance_config
FOR SELECT
USING (
  app.current_actor_kind() = 'tenant'
  AND (scope_type = 'global' OR tenant_id = app.current_tenant_id())
);

DROP POLICY IF EXISTS search_relevance_config_system_all ON search_relevance_config;
CREATE POLICY search_relevance_config_system_all ON search_relevance_config
FOR ALL
USING (app.current_actor_kind() = 'system')
WITH CHECK (app.current_actor_kind() = 'system');

DROP POLICY IF EXISTS search_audit_log_platform_select ON search_audit_log;
CREATE POLICY search_audit_log_platform_select ON search_audit_log
FOR SELECT
USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS search_audit_log_platform_insert ON search_audit_log;
CREATE POLICY search_audit_log_platform_insert ON search_audit_log
FOR INSERT
WITH CHECK (app.current_actor_kind() = 'platform' AND actor_scope = 'platform');

DROP POLICY IF EXISTS search_audit_log_system_all ON search_audit_log;
CREATE POLICY search_audit_log_system_all ON search_audit_log
FOR ALL
USING (app.current_actor_kind() = 'system')
WITH CHECK (app.current_actor_kind() = 'system');

DROP POLICY IF EXISTS product_system_search_projection_select ON "Product";
CREATE POLICY product_system_search_projection_select ON "Product"
FOR SELECT
USING (app.current_actor_kind() = 'system');

DROP POLICY IF EXISTS variant_system_search_projection_select ON "Variant";
CREATE POLICY variant_system_search_projection_select ON "Variant"
FOR SELECT
USING (app.current_actor_kind() = 'system');

DROP POLICY IF EXISTS taxonomy_system_search_projection_select ON "Taxonomy";
CREATE POLICY taxonomy_system_search_projection_select ON "Taxonomy"
FOR SELECT
USING (app.current_actor_kind() = 'system');

DROP POLICY IF EXISTS product_taxonomy_system_search_projection_select ON "ProductTaxonomy";
CREATE POLICY product_taxonomy_system_search_projection_select ON "ProductTaxonomy"
FOR SELECT
USING (app.current_actor_kind() = 'system');

REVOKE ALL ON FUNCTION app.guard_search_index_metadata_update() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.guard_search_relevance_config_update() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.reject_search_audit_mutation() FROM PUBLIC;
