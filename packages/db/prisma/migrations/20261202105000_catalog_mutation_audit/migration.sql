-- Append-only catalog mutation audit authority for governed merchant product/variant edits.
CREATE TABLE "CatalogMutationAudit" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "variantId" TEXT,
    "action" TEXT NOT NULL,
    "actorAccountId" TEXT,
    "actorType" TEXT NOT NULL DEFAULT 'user',
    "reason" TEXT,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CatalogMutationAudit_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "CatalogMutationAudit_tenantId_productId_idx" ON "CatalogMutationAudit"("tenantId", "productId");
CREATE INDEX "CatalogMutationAudit_tenantId_variantId_idx" ON "CatalogMutationAudit"("tenantId", "variantId");
CREATE INDEX "CatalogMutationAudit_tenantId_createdAt_idx" ON "CatalogMutationAudit"("tenantId", "createdAt");
