CREATE TABLE "notification_events" (
    "id" VARCHAR(26) NOT NULL,
    "channel" VARCHAR(16) NOT NULL,
    "template" VARCHAR(64) NOT NULL,
    "recipient" VARCHAR(255) NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "provider_message_id" VARCHAR(128),
    "failure_reason" VARCHAR(255),
    "correlation_id" VARCHAR(64),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT "notification_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "notification_events_template_created_at_idx"
    ON "notification_events"("template", "created_at");
