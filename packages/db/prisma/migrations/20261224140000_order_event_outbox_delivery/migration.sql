-- Durable order-event outbox, delivery work, merchant inbox entries, and
-- worker heartbeats. Payloads are intentionally minimal; contact details and
-- secrets are excluded by contract and by the shape of the written rows.

ALTER TABLE "orders" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;

CREATE TABLE "order_events" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "aggregate_type" TEXT NOT NULL,
    "aggregate_id" TEXT NOT NULL,
    "aggregate_version" INTEGER NOT NULL,
    "transition_id" TEXT,
    "event_type" TEXT NOT NULL,
    "schema_version" INTEGER NOT NULL,
    "payload" JSONB NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "fanout_completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_events_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "order_events_type_check" CHECK ("event_type" IN ('order_created', 'order_status_changed')),
    CONSTRAINT "order_events_schema_version_check" CHECK ("schema_version" = 1),
    CONSTRAINT "order_events_version_positive_check" CHECK ("aggregate_version" > 0)
);

CREATE UNIQUE INDEX "order_events_tenant_id_aggregate_type_aggregate_id_aggregat_key" ON "order_events"("tenant_id", "aggregate_type", "aggregate_id", "aggregate_version", "event_type");
CREATE INDEX "order_events_tenant_id_aggregate_id_idx" ON "order_events"("tenant_id", "aggregate_id");
CREATE INDEX "order_events_fanout_due_idx" ON "order_events"("occurred_at", "id") WHERE "fanout_completed_at" IS NULL;

CREATE TABLE "order_event_deliveries" (
    "id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "recipient_account_id" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "reminder_stage" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "scheduled_at" TIMESTAMPTZ(6) NOT NULL,
    "next_attempt_at" TIMESTAMPTZ(6) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 5,
    "claimed_by" TEXT,
    "claim_token" TEXT,
    "claimed_at" TIMESTAMPTZ(6),
    "claim_expires_at" TIMESTAMPTZ(6),
    "last_attempt_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "outcome" TEXT,
    "diagnostic_ref" TEXT,
    "provider_message_ref" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "order_event_deliveries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "order_event_deliveries_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "order_events"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "order_event_deliveries_status_check" CHECK ("status" IN ('pending', 'claimed', 'delivered', 'suppressed', 'dead')),
    CONSTRAINT "order_event_deliveries_channel_check" CHECK ("channel" IN ('merchant_inbox')),
    CONSTRAINT "order_event_deliveries_stage_check" CHECK ("reminder_stage" IN ('initial', 'reminder', 'escalation')),
    CONSTRAINT "order_event_deliveries_attempts_check" CHECK ("attempts" >= 0 AND "max_attempts" > 0),
    CONSTRAINT "order_event_deliveries_completion_state_check" CHECK (
      ("status" IN ('pending', 'claimed') AND "completed_at" IS NULL)
      OR ("status" IN ('delivered', 'suppressed', 'dead') AND "completed_at" IS NOT NULL)
    )
);

CREATE UNIQUE INDEX "order_event_deliveries_event_id_recipient_account_id_channe_key" ON "order_event_deliveries"("event_id", "recipient_account_id", "channel", "reminder_stage");
CREATE INDEX "order_event_deliveries_tenant_id_order_id_idx" ON "order_event_deliveries"("tenant_id", "order_id");
CREATE INDEX "order_event_deliveries_due_idx" ON "order_event_deliveries"("next_attempt_at", "id") WHERE "completed_at" IS NULL;
CREATE INDEX "order_event_deliveries_completed_at_idx" ON "order_event_deliveries"("completed_at") WHERE "completed_at" IS NOT NULL;
CREATE INDEX "order_event_deliveries_dead_idx" ON "order_event_deliveries"("completed_at", "id") WHERE "status" = 'dead';
CREATE INDEX "order_event_deliveries_claimed_by_claim_token_idx" ON "order_event_deliveries"("claimed_by", "claim_token");

CREATE TABLE "merchant_notification_entries" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "recipient_account_id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "delivery_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "reminder_stage" TEXT NOT NULL,
    "schema_version" INTEGER NOT NULL,
    "read_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "merchant_notification_entries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "merchant_notification_entries_delivery_id_key" UNIQUE ("delivery_id"),
    CONSTRAINT "merchant_notification_entries_delivery_id_fkey" FOREIGN KEY ("delivery_id") REFERENCES "order_event_deliveries"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "merchant_notification_entries_kind_check" CHECK ("kind" IN ('order_action_required')),
    CONSTRAINT "merchant_notification_entries_stage_check" CHECK ("reminder_stage" IN ('initial', 'reminder', 'escalation')),
    CONSTRAINT "merchant_notification_entries_schema_version_check" CHECK ("schema_version" = 1)
);

CREATE INDEX "merchant_notification_entries_tenant_id_recipient_account_i_idx" ON "merchant_notification_entries"("tenant_id", "recipient_account_id", "created_at");
CREATE INDEX "merchant_notification_entries_unread_idx" ON "merchant_notification_entries"("tenant_id", "recipient_account_id", "created_at") WHERE "read_at" IS NULL;
CREATE INDEX "merchant_notification_entries_tenant_id_order_id_idx" ON "merchant_notification_entries"("tenant_id", "order_id");

CREATE TABLE "order_event_worker_heartbeats" (
    "worker_id" TEXT NOT NULL,
    "worker_kind" TEXT NOT NULL,
    "version" TEXT,
    "started_at" TIMESTAMPTZ(6) NOT NULL,
    "heartbeat_at" TIMESTAMPTZ(6) NOT NULL,
    "last_scan_at" TIMESTAMPTZ(6),
    "completed_scans" INTEGER NOT NULL DEFAULT 0,
    "last_error_ref" TEXT,
    "stopped_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "order_event_worker_heartbeats_pkey" PRIMARY KEY ("worker_id"),
    CONSTRAINT "order_event_worker_heartbeats_kind_check" CHECK ("worker_kind" = 'order_event_delivery')
);

CREATE INDEX "order_event_worker_heartbeats_worker_kind_heartbeat_at_idx" ON "order_event_worker_heartbeats"("worker_kind", "heartbeat_at");
