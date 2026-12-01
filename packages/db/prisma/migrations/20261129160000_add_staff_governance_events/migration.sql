-- CreateTable
CREATE TABLE "staff_governance_events" (
    "id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "actor_account_id" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "role_code" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "correlation_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_governance_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "staff_governance_events_account_id_created_at_idx" ON "staff_governance_events"("account_id", "created_at");

-- CreateIndex
CREATE INDEX "staff_governance_events_actor_account_id_created_at_idx" ON "staff_governance_events"("actor_account_id", "created_at");

-- AddForeignKey
ALTER TABLE "staff_governance_events" ADD CONSTRAINT "staff_governance_events_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "staff_governance_events"
ADD CONSTRAINT "staff_governance_events_allowed_action"
CHECK ("action" IN ('assign_staff_role', 'revoke_staff_role'));
