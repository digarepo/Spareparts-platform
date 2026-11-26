CREATE TABLE "payments" (
    "id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "provider" TEXT NOT NULL,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "payments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "payments_amount_positive" CHECK ("amount_minor" > 0),
    CONSTRAINT "payments_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$'),
    CONSTRAINT "payments_status_closed_set" CHECK ("status" IN ('pending', 'processing', 'authorized', 'held', 'succeeded', 'failed', 'cancelled', 'expired', 'refunded'))
);

CREATE TABLE "payment_attempts" (
    "id" TEXT NOT NULL,
    "payment_id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "provider_intent_id" TEXT,
    "provider_payment_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'initiated',
    "failure_reason" TEXT,
    "provider_payload" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "completed_at" TIMESTAMP(3),
    CONSTRAINT "payment_attempts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "payment_attempts_status_closed_set" CHECK ("status" IN ('initiated', 'redirected', 'processing', 'completed', 'failed', 'timeout')),
    CONSTRAINT "payment_attempts_completed_terminal" CHECK (("status" IN ('completed', 'failed', 'timeout') AND "completed_at" IS NOT NULL) OR ("status" NOT IN ('completed', 'failed', 'timeout') AND "completed_at" IS NULL))
);

CREATE TABLE "payment_provider_events" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "provider_event_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "raw_payload" JSONB NOT NULL,
    "payment_id" TEXT,
    "payment_attempt_id" TEXT,
    "processing_status" TEXT NOT NULL DEFAULT 'received',
    "processing_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "payment_provider_events_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "payment_provider_events_processing_closed_set" CHECK ("processing_status" IN ('received', 'processed', 'failed'))
);

CREATE INDEX "payments_tenant_id_order_id_idx" ON "payments"("tenant_id", "order_id");
CREATE INDEX "payments_customer_id_idx" ON "payments"("customer_id");
CREATE INDEX "payments_tenant_id_status_idx" ON "payments"("tenant_id", "status");
CREATE INDEX "payments_order_id_idx" ON "payments"("order_id");
CREATE UNIQUE INDEX "payments_one_active_per_obligation" ON "payments"("order_id", "tenant_id") WHERE "status" IN ('pending', 'processing', 'authorized', 'held');

CREATE UNIQUE INDEX "payment_attempts_payment_id_idempotency_key_key" ON "payment_attempts"("payment_id", "idempotency_key");
CREATE INDEX "payment_attempts_payment_id_idx" ON "payment_attempts"("payment_id");
CREATE INDEX "payment_attempts_provider_provider_intent_id_idx" ON "payment_attempts"("provider", "provider_intent_id");
CREATE INDEX "payment_attempts_provider_provider_payment_id_idx" ON "payment_attempts"("provider", "provider_payment_id");
CREATE UNIQUE INDEX "payment_attempts_provider_intent_unique" ON "payment_attempts"("provider", "provider_intent_id") WHERE "provider_intent_id" IS NOT NULL;
CREATE UNIQUE INDEX "payment_attempts_provider_payment_unique" ON "payment_attempts"("provider", "provider_payment_id") WHERE "provider_payment_id" IS NOT NULL;
CREATE INDEX "payment_attempts_status_idx" ON "payment_attempts"("status");

CREATE UNIQUE INDEX "payment_provider_events_provider_provider_event_id_key" ON "payment_provider_events"("provider", "provider_event_id");
CREATE INDEX "payment_provider_events_payment_attempt_id_idx" ON "payment_provider_events"("payment_attempt_id");
CREATE INDEX "payment_provider_events_payment_id_idx" ON "payment_provider_events"("payment_id");
CREATE INDEX "payment_provider_events_processing_status_idx" ON "payment_provider_events"("processing_status");
CREATE INDEX "payment_provider_events_received_at_idx" ON "payment_provider_events"("received_at");

ALTER TABLE "payments" ADD CONSTRAINT "payments_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payment_attempts" ADD CONSTRAINT "payment_attempts_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payment_provider_events" ADD CONSTRAINT "payment_provider_events_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payment_provider_events" ADD CONSTRAINT "payment_provider_events_payment_attempt_id_fkey" FOREIGN KEY ("payment_attempt_id") REFERENCES "payment_attempts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
