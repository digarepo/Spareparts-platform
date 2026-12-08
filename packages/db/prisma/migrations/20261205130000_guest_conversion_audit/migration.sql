-- Guest-to-account conversion audit evidence.
--
-- The rows are internal append-only transition evidence. They deliberately
-- carry internal references and structured counts/results only: no plaintext
-- guest tokens, contact email addresses, customer personal data, IP addresses,
-- or user agents. The guest session reference remains useful even if the
-- ephemeral session row is later expired or removed.

CREATE TABLE "guest_conversion_audit" (
    "id" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "outcome" TEXT NOT NULL DEFAULT 'succeeded',
    "account_id" TEXT NOT NULL,
    "identity_id" TEXT NOT NULL,
    "guest_session_id" TEXT,
    "guest_customer_id" TEXT,
    "cart_ids" JSONB NOT NULL DEFAULT '[]'::jsonb,
    "order_ids" JSONB NOT NULL DEFAULT '[]'::jsonb,
    "detail" JSONB,
    "failure_reason" TEXT,
    "correlation_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "guest_conversion_audit_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "guest_conversion_audit_operation_check"
        CHECK ("operation" IN ('cart_merge', 'order_claim')),
    CONSTRAINT "guest_conversion_audit_outcome_check"
        CHECK ("outcome" IN ('succeeded', 'noop', 'failed')),
    CONSTRAINT "guest_conversion_audit_cart_ids_array_check"
        CHECK (jsonb_typeof("cart_ids") = 'array'),
    CONSTRAINT "guest_conversion_audit_order_ids_array_check"
        CHECK (jsonb_typeof("order_ids") = 'array')
);

CREATE INDEX "guest_conversion_audit_account_operation_created_idx"
    ON "guest_conversion_audit"("account_id", "operation", "created_at");

CREATE INDEX "guest_conversion_audit_guest_session_operation_created_idx"
    ON "guest_conversion_audit"("guest_session_id", "operation", "created_at");

CREATE INDEX "guest_conversion_audit_correlation_id_idx"
    ON "guest_conversion_audit"("correlation_id");
