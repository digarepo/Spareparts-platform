-- CreateTable
CREATE TABLE "search_index_metadata" (
    "id" TEXT NOT NULL,
    "index_name" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "mapping_hash" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "rebuild_state" TEXT NOT NULL DEFAULT 'building',
    "last_rebuild_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "search_index_metadata_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "search_index_metadata_version_positive" CHECK ("version" > 0),
    CONSTRAINT "search_index_metadata_rebuild_state_closed_set" CHECK ("rebuild_state" IN ('building', 'ready', 'failed'))
);

-- CreateTable
CREATE TABLE "search_relevance_config" (
    "id" TEXT NOT NULL,
    "scope_type" TEXT NOT NULL,
    "tenant_id" TEXT,
    "config_type" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "version" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "reason" TEXT NOT NULL,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "search_relevance_config_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "search_relevance_config_scope_closed_set" CHECK ("scope_type" IN ('global', 'tenant')),
    CONSTRAINT "search_relevance_config_type_closed_set" CHECK ("config_type" IN ('synonym', 'weight')),
    CONSTRAINT "search_relevance_config_status_closed_set" CHECK ("status" IN ('active', 'superseded')),
    CONSTRAINT "search_relevance_config_version_positive" CHECK ("version" > 0),
    CONSTRAINT "search_relevance_config_tenant_scope" CHECK (
      ("scope_type" = 'tenant' AND "tenant_id" IS NOT NULL) OR
      ("scope_type" = 'global' AND "tenant_id" IS NULL)
    )
);

-- CreateTable
CREATE TABLE "search_audit_log" (
    "id" TEXT NOT NULL,
    "actor_id" TEXT NOT NULL,
    "actor_scope" TEXT NOT NULL,
    "change_type" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT,
    "before_state" JSONB,
    "after_state" JSONB,
    "reason" TEXT NOT NULL,
    "correlation_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "search_audit_log_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "search_audit_log_actor_scope_closed_set" CHECK ("actor_scope" IN ('platform', 'system')),
    CONSTRAINT "search_audit_log_change_type_closed_set" CHECK ("change_type" IN ('synonym_updated', 'weights_updated', 'index_rebuild_started', 'index_rebuild_completed', 'index_rebuild_failed'))
);

-- CreateIndex
CREATE UNIQUE INDEX "search_index_metadata_index_name_version_key" ON "search_index_metadata"("index_name", "version");
CREATE INDEX "search_index_metadata_entity_type_active_idx" ON "search_index_metadata"("entity_type", "active");
CREATE INDEX "search_index_metadata_rebuild_state_idx" ON "search_index_metadata"("rebuild_state");
CREATE INDEX "search_relevance_config_scope_type_tenant_id_config_type_key_status_idx" ON "search_relevance_config"("scope_type", "tenant_id", "config_type", "key", "status");
CREATE INDEX "search_relevance_config_tenant_id_idx" ON "search_relevance_config"("tenant_id");
CREATE INDEX "search_audit_log_actor_scope_created_at_idx" ON "search_audit_log"("actor_scope", "created_at");
CREATE INDEX "search_audit_log_change_type_created_at_idx" ON "search_audit_log"("change_type", "created_at");
CREATE INDEX "search_audit_log_entity_type_entity_id_idx" ON "search_audit_log"("entity_type", "entity_id");

-- AddForeignKey
ALTER TABLE "search_relevance_config" ADD CONSTRAINT "search_relevance_config_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
