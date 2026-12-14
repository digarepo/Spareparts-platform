-- Append-only audit authority for explicit tenant order transition attempts.
CREATE TABLE "OrderTransitionAudit" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT,
    "orderId" TEXT NOT NULL,
    "intent" TEXT NOT NULL DEFAULT 'order_status_transition',
    "targetStatus" TEXT NOT NULL,
    "previousStatus" TEXT,
    "newStatus" TEXT,
    "outcome" TEXT NOT NULL,
    "actorAccountId" TEXT,
    "actorScope" TEXT NOT NULL,
    "actorType" TEXT NOT NULL DEFAULT 'tenant',
    "reason" TEXT,
    "failureReason" TEXT,
    "statusHistoryId" TEXT,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrderTransitionAudit_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "OrderTransitionAudit_tenantId_orderId_idx" ON "OrderTransitionAudit"("tenantId", "orderId");
CREATE INDEX "OrderTransitionAudit_tenantId_createdAt_idx" ON "OrderTransitionAudit"("tenantId", "createdAt");
CREATE INDEX "OrderTransitionAudit_orderId_createdAt_idx" ON "OrderTransitionAudit"("orderId", "createdAt");
CREATE INDEX "OrderTransitionAudit_correlationId_idx" ON "OrderTransitionAudit"("correlationId");
