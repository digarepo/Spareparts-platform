-- CreateTable
CREATE TABLE "tenant_governance_events" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "actor_account_id" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "previous_status" TEXT NOT NULL,
    "next_status" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "correlation_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_governance_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "tenant_governance_events_tenant_id_created_at_idx" ON "tenant_governance_events"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "tenant_governance_events_actor_account_id_created_at_idx" ON "tenant_governance_events"("actor_account_id", "created_at");

-- AddForeignKey
ALTER TABLE "tenant_governance_events" ADD CONSTRAINT "tenant_governance_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
