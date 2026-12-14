-- CreateTable
CREATE TABLE "platform_audit_events" (
    "id" TEXT NOT NULL,
    "actor_account_id" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "outcome" TEXT NOT NULL DEFAULT 'succeeded',
    "entity_type" TEXT,
    "entity_id" TEXT,
    "detail" JSONB,
    "reason" TEXT NOT NULL,
    "correlation_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin_audit_saved_views" (
    "id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "filters" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "admin_audit_saved_views_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "platform_audit_events_created_at_idx" ON "platform_audit_events"("created_at");

-- CreateIndex
CREATE INDEX "platform_audit_events_actor_account_id_created_at_idx" ON "platform_audit_events"("actor_account_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "admin_audit_saved_views_account_id_name_key" ON "admin_audit_saved_views"("account_id", "name");

-- CreateIndex
CREATE INDEX "admin_audit_saved_views_account_id_created_at_idx" ON "admin_audit_saved_views"("account_id", "created_at");
