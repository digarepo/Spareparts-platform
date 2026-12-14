-- The governed index drop never deletes registry rows: droppedAt transitions
-- exactly once from null to set and can never be reversed or rewritten,
-- matching the append-only posture of the search governance schema.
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
  IF NEW.dropped_at IS DISTINCT FROM OLD.dropped_at
     AND NOT (OLD.dropped_at IS NULL AND NEW.dropped_at IS NOT NULL) THEN
    RAISE EXCEPTION 'search index dropped marker can only transition from null to set';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION app.guard_search_index_metadata_update() FROM PUBLIC;
