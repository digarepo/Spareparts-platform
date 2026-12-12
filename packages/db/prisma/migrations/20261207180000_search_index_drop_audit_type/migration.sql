-- Extend the search audit vocabulary with the governed index drop. The
-- closed-set constraint exists so every audit change type is introduced
-- through reviewed migration rather than application convenience.
ALTER TABLE "search_audit_log" DROP CONSTRAINT "search_audit_log_change_type_closed_set";
ALTER TABLE "search_audit_log" ADD CONSTRAINT "search_audit_log_change_type_closed_set" CHECK ("change_type" IN ('synonym_updated', 'weights_updated', 'index_rebuild_started', 'index_rebuild_completed', 'index_rebuild_failed', 'index_version_dropped'));
