-- AlterTable
ALTER TABLE "payment_provider_events" ADD COLUMN     "payment_session_id" TEXT;

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "payment_session_id" TEXT;

-- CreateTable
CREATE TABLE "payment_sessions" (
    "id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "total_amount_minor" BIGINT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "provider" TEXT NOT NULL,
    "provider_session_reference" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "request_fingerprint" TEXT NOT NULL,
    "failure_reason" TEXT,
    "provider_payload" JSONB,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_session_orders" (
    "payment_session_id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_session_orders_pkey" PRIMARY KEY ("payment_session_id","order_id")
);

-- CreateTable
CREATE TABLE "payment_session_splits" (
    "id" TEXT NOT NULL,
    "payment_session_id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_session_splits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_escrow_controls" (
    "id" TEXT NOT NULL,
    "payment_session_id" TEXT NOT NULL,
    "payment_split_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'held',
    "resolution" TEXT,
    "resolution_reason" TEXT,
    "resolution_idempotency_key" TEXT,
    "resolution_actor_id" TEXT,
    "resolution_note" TEXT,
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_escrow_controls_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "payment_sessions_customer_id_status_idx" ON "payment_sessions"("customer_id", "status");

-- CreateIndex
CREATE INDEX "payment_sessions_provider_provider_session_reference_idx" ON "payment_sessions"("provider", "provider_session_reference");

-- CreateIndex
CREATE INDEX "payment_sessions_status_idx" ON "payment_sessions"("status");

-- CreateIndex
CREATE UNIQUE INDEX "payment_sessions_customer_id_idempotency_key_key" ON "payment_sessions"("customer_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "payment_session_orders_order_id_idx" ON "payment_session_orders"("order_id");

-- CreateIndex
CREATE INDEX "payment_session_splits_tenant_id_idx" ON "payment_session_splits"("tenant_id");

-- CreateIndex
CREATE INDEX "payment_session_splits_order_id_idx" ON "payment_session_splits"("order_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_session_splits_payment_session_id_tenant_id_key" ON "payment_session_splits"("payment_session_id", "tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_session_splits_payment_session_id_order_id_key" ON "payment_session_splits"("payment_session_id", "order_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_escrow_controls_payment_split_id_key" ON "payment_escrow_controls"("payment_split_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_escrow_controls_resolution_idempotency_key_key" ON "payment_escrow_controls"("resolution_idempotency_key");

-- CreateIndex
CREATE INDEX "payment_escrow_controls_tenant_id_status_idx" ON "payment_escrow_controls"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "payment_escrow_controls_payment_session_id_idx" ON "payment_escrow_controls"("payment_session_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_escrow_controls_payment_session_id_tenant_id_key" ON "payment_escrow_controls"("payment_session_id", "tenant_id");

-- CreateIndex
CREATE INDEX "payment_provider_events_payment_session_id_idx" ON "payment_provider_events"("payment_session_id");

-- CreateIndex
CREATE INDEX "payments_payment_session_id_idx" ON "payments"("payment_session_id");

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_payment_session_id_fkey" FOREIGN KEY ("payment_session_id") REFERENCES "payment_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_provider_events" ADD CONSTRAINT "payment_provider_events_payment_session_id_fkey" FOREIGN KEY ("payment_session_id") REFERENCES "payment_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_session_orders" ADD CONSTRAINT "payment_session_orders_payment_session_id_fkey" FOREIGN KEY ("payment_session_id") REFERENCES "payment_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_session_orders" ADD CONSTRAINT "payment_session_orders_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_session_splits" ADD CONSTRAINT "payment_session_splits_payment_session_id_fkey" FOREIGN KEY ("payment_session_id") REFERENCES "payment_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_session_splits" ADD CONSTRAINT "payment_session_splits_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_escrow_controls" ADD CONSTRAINT "payment_escrow_controls_payment_session_id_fkey" FOREIGN KEY ("payment_session_id") REFERENCES "payment_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_escrow_controls" ADD CONSTRAINT "payment_escrow_controls_payment_split_id_fkey" FOREIGN KEY ("payment_split_id") REFERENCES "payment_session_splits"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Financial invariant checks not expressible as portable Prisma schema attributes.
ALTER TABLE "payment_sessions"
  ADD CONSTRAINT "payment_sessions_amount_positive" CHECK ("total_amount_minor" > 0),
  ADD CONSTRAINT "payment_sessions_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "payment_sessions_status_closed_set" CHECK ("status" IN ('pending', 'processing', 'authorized', 'held', 'succeeded', 'failed', 'cancelled', 'expired', 'refunded'));

ALTER TABLE "payment_session_splits"
  ADD CONSTRAINT "payment_session_splits_amount_positive" CHECK ("amount_minor" > 0),
  ADD CONSTRAINT "payment_session_splits_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$');

ALTER TABLE "payment_escrow_controls"
  ADD CONSTRAINT "payment_escrow_controls_amount_positive" CHECK ("amount_minor" > 0),
  ADD CONSTRAINT "payment_escrow_controls_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "payment_escrow_controls_status_closed_set" CHECK ("status" IN ('held', 'in_escrow', 'released', 'returned')),
  ADD CONSTRAINT "payment_escrow_controls_resolution_closed_set" CHECK ("resolution" IS NULL OR "resolution" IN ('released_to_tenant', 'returned_to_customer', 'policy_redirect')),
  ADD CONSTRAINT "payment_escrow_controls_resolution_consistency" CHECK (
    ("status" IN ('held', 'in_escrow') AND "resolution" IS NULL AND "resolved_at" IS NULL) OR
    ("status" IN ('released', 'returned') AND "resolution" IS NOT NULL AND "resolved_at" IS NOT NULL)
  ),
  ADD CONSTRAINT "payment_escrow_controls_resolution_matches_status" CHECK (
    ("status" = 'released' AND "resolution" = 'released_to_tenant') OR
    ("status" = 'returned' AND "resolution" = 'returned_to_customer') OR
    ("status" IN ('held', 'in_escrow'))
  );

CREATE UNIQUE INDEX "payment_sessions_provider_session_unique"
ON "payment_sessions"("provider", "provider_session_reference")
WHERE "provider_session_reference" IS NOT NULL;
