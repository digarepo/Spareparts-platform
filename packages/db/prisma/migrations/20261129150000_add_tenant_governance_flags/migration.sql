-- AlterTable
ALTER TABLE "tenant_governance_events" ADD COLUMN "flag_code" TEXT;

-- CreateTable
CREATE TABLE "tenant_governance_flags" (
    "tenant_id" TEXT NOT NULL,
    "flag" TEXT NOT NULL,
    "note" TEXT,
    "created_by_account_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_governance_flags_pkey" PRIMARY KEY ("tenant_id", "flag")
);

-- CreateIndex
CREATE INDEX "tenant_governance_flags_created_by_account_id_created_at_idx" ON "tenant_governance_flags"("created_by_account_id", "created_at");

-- AddForeignKey
ALTER TABLE "tenant_governance_flags" ADD CONSTRAINT "tenant_governance_flags_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
