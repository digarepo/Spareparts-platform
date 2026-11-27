-- Serialize governed rebuild creation even if application-level checks race.
CREATE UNIQUE INDEX "search_index_metadata_one_building_per_entity"
ON "search_index_metadata" ("index_name", "entity_type")
WHERE "rebuild_state" = 'building';

-- Exactly one metadata row may be active for a logical search index/entity.
CREATE UNIQUE INDEX "search_index_metadata_one_active_per_entity"
ON "search_index_metadata" ("index_name", "entity_type")
WHERE "active" = true;

-- Exactly one active governed configuration version may exist per scope/key.
CREATE UNIQUE INDEX "search_relevance_config_one_active_version"
ON "search_relevance_config" ("scope_type", COALESCE("tenant_id", ''), "config_type", "key")
WHERE "status" = 'active';
