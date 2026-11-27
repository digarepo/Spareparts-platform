-- CreateTable
CREATE TABLE "payment_coverage_projections" (
    "order_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "amount_due_minor" BIGINT NOT NULL,
    "amount_covered_minor" BIGINT NOT NULL,
    "coverage_status" TEXT NOT NULL,
    "contributing_payment_ids" JSONB NOT NULL,
    "evaluated_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_coverage_projections_pkey" PRIMARY KEY ("order_id")
);

-- CreateIndex
CREATE INDEX "payment_coverage_projections_tenant_id_coverage_status_idx" ON "payment_coverage_projections"("tenant_id", "coverage_status");

-- CreateIndex
CREATE INDEX "payment_coverage_projections_customer_id_idx" ON "payment_coverage_projections"("customer_id");

-- CreateIndex
CREATE INDEX "payment_coverage_projections_evaluated_at_idx" ON "payment_coverage_projections"("evaluated_at");

-- AddForeignKey
ALTER TABLE "payment_coverage_projections" ADD CONSTRAINT "payment_coverage_projections_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Financial and coverage invariant checks not expressible as portable Prisma schema attributes.
ALTER TABLE "payment_coverage_projections"
  ADD CONSTRAINT "payment_coverage_projection_amounts_nonnegative" CHECK ("amount_due_minor" >= 0 AND "amount_covered_minor" >= 0),
  ADD CONSTRAINT "payment_coverage_projection_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "payment_coverage_projection_status_closed_set" CHECK ("coverage_status" IN ('insufficient', 'partial', 'complete')),
  ADD CONSTRAINT "payment_coverage_projection_status_amount_consistency" CHECK (
    ("coverage_status" = 'insufficient' AND "amount_covered_minor" = 0) OR
    ("coverage_status" = 'partial' AND "amount_covered_minor" > 0 AND "amount_covered_minor" < "amount_due_minor") OR
    ("coverage_status" = 'complete' AND "amount_covered_minor" >= "amount_due_minor")
  );
