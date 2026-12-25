-- P05 confirmation policy shadow mode: per-tenant opt-in and append-only
-- shadow decision evidence. Neither table alters order behavior; they record
-- what the policy would decide.

CREATE TABLE "tenant_confirmation_preferences" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "automatic_confirmation_opt_in" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tenant_confirmation_preferences_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "tenant_confirmation_preferences_tenant_id_key" ON "tenant_confirmation_preferences"("tenant_id");

CREATE TABLE "order_confirmation_decisions" (
    "id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "decision" TEXT NOT NULL,
    "reason_codes" JSONB NOT NULL,
    "fact_snapshot" JSONB NOT NULL,
    "policy_version" TEXT NOT NULL,
    "evaluated_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_confirmation_decisions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "order_confirmation_decisions_order_id_key" ON "order_confirmation_decisions"("order_id");
CREATE INDEX "order_confirmation_decisions_tenant_evaluated" ON "order_confirmation_decisions"("tenant_id", "evaluated_at");
CREATE INDEX "order_confirmation_decisions_decision" ON "order_confirmation_decisions"("decision", "evaluated_at");

ALTER TABLE "order_confirmation_decisions"
    ADD CONSTRAINT "order_confirmation_decisions_mode_check"
    CHECK ("mode" IN ('shadow'));

ALTER TABLE "order_confirmation_decisions"
    ADD CONSTRAINT "order_confirmation_decisions_decision_check"
    CHECK ("decision" IN ('eligible', 'ineligible'));
