-- Merchant notification channels: widened delivery channels, account-scoped
-- push subscriptions, per-account notification preferences, tenant operating
-- hours, and nullable delivery cost evidence on the outbound ledger.
--
-- Device endpoints and subscription keys are credentials; nothing in this
-- migration grants broader access than the recipient-ownership model
-- enforced by RLS-102.

ALTER TABLE "order_event_deliveries" DROP CONSTRAINT "order_event_deliveries_channel_check";
ALTER TABLE "order_event_deliveries"
  ADD CONSTRAINT "order_event_deliveries_channel_check"
  CHECK ("channel" IN ('merchant_inbox', 'web_push', 'sms'));

CREATE TABLE "merchant_push_subscriptions" (
    "id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh_key" TEXT NOT NULL,
    "auth_key" TEXT NOT NULL,
    "device_label" TEXT,
    "user_agent" TEXT,
    "expiration_time" TIMESTAMPTZ(6),
    "disabled_at" TIMESTAMPTZ(6),
    "disable_reason" TEXT,
    "last_used_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "merchant_push_subscriptions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "merchant_push_subscriptions_account_fkey" FOREIGN KEY ("account_id") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "merchant_push_subscriptions_device_label_len" CHECK (char_length("device_label") <= 120),
    CONSTRAINT "merchant_push_subscriptions_disable_reason_len" CHECK (char_length("disable_reason") <= 120)
);

CREATE UNIQUE INDEX "merchant_push_subscriptions_endpoint_key" ON "merchant_push_subscriptions"("endpoint");
CREATE INDEX "merchant_push_subscriptions_account_id_idx" ON "merchant_push_subscriptions"("account_id");
CREATE INDEX "merchant_push_subscriptions_active_account_idx" ON "merchant_push_subscriptions"("account_id") WHERE "disabled_at" IS NULL;

CREATE TABLE "merchant_notification_preferences" (
    "account_id" TEXT NOT NULL,
    "push_enabled" BOOLEAN NOT NULL DEFAULT true,
    "reminders_enabled" BOOLEAN NOT NULL DEFAULT true,
    "escalation_enabled" BOOLEAN NOT NULL DEFAULT true,
    "sms_fallback_enabled" BOOLEAN NOT NULL DEFAULT false,
    "sms_phone" TEXT,
    "marketing_enabled" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "merchant_notification_preferences_pkey" PRIMARY KEY ("account_id"),
    CONSTRAINT "merchant_notification_preferences_account_fkey" FOREIGN KEY ("account_id") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "merchant_notification_preferences_sms_phone_check" CHECK ("sms_phone" IS NULL OR "sms_phone" ~ '^\+[1-9][0-9]{6,14}$')
);

CREATE TABLE "tenant_operating_hours" (
    "tenant_id" TEXT NOT NULL,
    "weekday" INTEGER NOT NULL,
    "open_minute" INTEGER,
    "close_minute" INTEGER,
    "closed" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "tenant_operating_hours_pkey" PRIMARY KEY ("tenant_id", "weekday"),
    CONSTRAINT "tenant_operating_hours_tenant_fkey" FOREIGN KEY ("tenant_id") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "tenant_operating_hours_weekday_check" CHECK ("weekday" BETWEEN 1 AND 7),
    CONSTRAINT "tenant_operating_hours_minutes_check" CHECK (
      ("open_minute" IS NULL AND "close_minute" IS NULL)
      OR ("open_minute" BETWEEN 0 AND 1439 AND "close_minute" BETWEEN 1 AND 1440)
    ),
    CONSTRAINT "tenant_operating_hours_shape_check" CHECK (
      "closed" = true
      OR ("open_minute" IS NOT NULL AND "close_minute" IS NOT NULL AND "open_minute" < "close_minute")
    )
);

ALTER TABLE "notification_events" ADD COLUMN "cost_amount" NUMERIC(12,4);
ALTER TABLE "notification_events" ADD COLUMN "cost_currency" VARCHAR(3);
ALTER TABLE "notification_events"
  ADD CONSTRAINT "notification_events_cost_shape_check" CHECK (
    ("cost_amount" IS NULL AND "cost_currency" IS NULL)
    OR ("cost_amount" IS NOT NULL AND "cost_amount" >= 0 AND "cost_currency" IS NOT NULL)
  );
CREATE INDEX "notification_events_channel_created_at_idx" ON "notification_events"("channel", "created_at");
