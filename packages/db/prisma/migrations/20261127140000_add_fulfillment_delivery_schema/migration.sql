-- CreateTable
CREATE TABLE "fulfillments" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'created',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fulfillments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fulfillment_items" (
    "id" TEXT NOT NULL,
    "fulfillment_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "order_item_id" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fulfillment_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fulfillment_status_history" (
    "id" TEXT NOT NULL,
    "fulfillment_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "from_status" TEXT,
    "to_status" TEXT NOT NULL,
    "actor_id" TEXT,
    "actor_type" TEXT NOT NULL DEFAULT 'tenant',
    "reason" TEXT,
    "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fulfillment_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shipments" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "fulfillment_id" TEXT NOT NULL,
    "carrier" TEXT NOT NULL,
    "tracking_number" TEXT,
    "shipping_service" TEXT,
    "status" TEXT NOT NULL DEFAULT 'created',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shipments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shipment_items" (
    "id" TEXT NOT NULL,
    "shipment_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "fulfillment_item_id" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shipment_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shipment_status_history" (
    "id" TEXT NOT NULL,
    "shipment_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "from_status" TEXT,
    "to_status" TEXT NOT NULL,
    "actor_id" TEXT,
    "actor_type" TEXT NOT NULL DEFAULT 'tenant',
    "reason" TEXT,
    "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shipment_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tracking_events" (
    "id" TEXT NOT NULL,
    "shipment_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "event_time" TIMESTAMP(3) NOT NULL,
    "location" TEXT,
    "description" TEXT,
    "recorded_by" TEXT,
    "actor_type" TEXT NOT NULL DEFAULT 'tenant',
    "recorded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tracking_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery_confirmations" (
    "id" TEXT NOT NULL,
    "shipment_id" TEXT NOT NULL,
    "delivered_at" TIMESTAMP(3) NOT NULL,
    "recipient_name" TEXT,
    "proof_of_delivery" JSONB,
    "recorded_by" TEXT,
    "actor_type" TEXT NOT NULL DEFAULT 'tenant',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "delivery_confirmations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "fulfillments_tenant_id_status_idx" ON "fulfillments"("tenant_id", "status");
CREATE INDEX "fulfillments_tenant_id_order_id_idx" ON "fulfillments"("tenant_id", "order_id");
CREATE INDEX "fulfillments_order_id_idx" ON "fulfillments"("order_id");
CREATE INDEX "fulfillments_created_at_idx" ON "fulfillments"("created_at");

CREATE UNIQUE INDEX "fulfillment_items_fulfillment_id_order_item_id_key" ON "fulfillment_items"("fulfillment_id", "order_item_id");
CREATE INDEX "fulfillment_items_tenant_id_fulfillment_id_idx" ON "fulfillment_items"("tenant_id", "fulfillment_id");
CREATE INDEX "fulfillment_items_tenant_id_order_item_id_idx" ON "fulfillment_items"("tenant_id", "order_item_id");
CREATE INDEX "fulfillment_items_order_item_id_idx" ON "fulfillment_items"("order_item_id");

CREATE INDEX "fulfillment_status_history_tenant_id_fulfillment_id_idx" ON "fulfillment_status_history"("tenant_id", "fulfillment_id");
CREATE INDEX "fulfillment_status_history_fulfillment_id_occurred_at_idx" ON "fulfillment_status_history"("fulfillment_id", "occurred_at");
CREATE INDEX "fulfillment_status_history_tenant_id_occurred_at_idx" ON "fulfillment_status_history"("tenant_id", "occurred_at");

CREATE INDEX "shipments_tenant_id_status_idx" ON "shipments"("tenant_id", "status");
CREATE INDEX "shipments_tenant_id_fulfillment_id_idx" ON "shipments"("tenant_id", "fulfillment_id");
CREATE INDEX "shipments_fulfillment_id_idx" ON "shipments"("fulfillment_id");
CREATE INDEX "shipments_tenant_id_carrier_tracking_number_idx" ON "shipments"("tenant_id", "carrier", "tracking_number");
CREATE INDEX "shipments_created_at_idx" ON "shipments"("created_at");

CREATE UNIQUE INDEX "shipment_items_shipment_id_fulfillment_item_id_key" ON "shipment_items"("shipment_id", "fulfillment_item_id");
CREATE INDEX "shipment_items_tenant_id_shipment_id_idx" ON "shipment_items"("tenant_id", "shipment_id");
CREATE INDEX "shipment_items_tenant_id_fulfillment_item_id_idx" ON "shipment_items"("tenant_id", "fulfillment_item_id");
CREATE INDEX "shipment_items_fulfillment_item_id_idx" ON "shipment_items"("fulfillment_item_id");

CREATE INDEX "shipment_status_history_tenant_id_shipment_id_idx" ON "shipment_status_history"("tenant_id", "shipment_id");
CREATE INDEX "shipment_status_history_shipment_id_occurred_at_idx" ON "shipment_status_history"("shipment_id", "occurred_at");
CREATE INDEX "shipment_status_history_tenant_id_occurred_at_idx" ON "shipment_status_history"("tenant_id", "occurred_at");

CREATE INDEX "tracking_events_shipment_id_event_time_idx" ON "tracking_events"("shipment_id", "event_time");
CREATE INDEX "tracking_events_shipment_id_recorded_at_idx" ON "tracking_events"("shipment_id", "recorded_at");
CREATE INDEX "tracking_events_event_type_idx" ON "tracking_events"("event_type");

CREATE UNIQUE INDEX "delivery_confirmations_shipment_id_key" ON "delivery_confirmations"("shipment_id");
CREATE INDEX "delivery_confirmations_delivered_at_idx" ON "delivery_confirmations"("delivered_at");

-- AddForeignKey
ALTER TABLE "fulfillments" ADD CONSTRAINT "fulfillments_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "fulfillment_items" ADD CONSTRAINT "fulfillment_items_fulfillment_id_fkey" FOREIGN KEY ("fulfillment_id") REFERENCES "fulfillments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "fulfillment_items" ADD CONSTRAINT "fulfillment_items_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "fulfillment_status_history" ADD CONSTRAINT "fulfillment_status_history_fulfillment_id_fkey" FOREIGN KEY ("fulfillment_id") REFERENCES "fulfillments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_fulfillment_id_fkey" FOREIGN KEY ("fulfillment_id") REFERENCES "fulfillments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "shipment_items" ADD CONSTRAINT "shipment_items_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "shipment_items" ADD CONSTRAINT "shipment_items_fulfillment_item_id_fkey" FOREIGN KEY ("fulfillment_item_id") REFERENCES "fulfillment_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "shipment_status_history" ADD CONSTRAINT "shipment_status_history_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "tracking_events" ADD CONSTRAINT "tracking_events_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "delivery_confirmations" ADD CONSTRAINT "delivery_confirmations_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Operational invariant checks not expressible as portable Prisma schema attributes.
ALTER TABLE "fulfillments"
  ADD CONSTRAINT "fulfillments_status_closed_set" CHECK ("status" IN ('created', 'processing', 'packed', 'dispatched', 'completed', 'cancelled'));

ALTER TABLE "fulfillment_items"
  ADD CONSTRAINT "fulfillment_items_quantity_positive" CHECK ("quantity" > 0);

ALTER TABLE "fulfillment_status_history"
  ADD CONSTRAINT "fulfillment_status_history_from_status_closed_set" CHECK ("from_status" IS NULL OR "from_status" IN ('created', 'processing', 'packed', 'dispatched', 'completed', 'cancelled')),
  ADD CONSTRAINT "fulfillment_status_history_to_status_closed_set" CHECK ("to_status" IN ('created', 'processing', 'packed', 'dispatched', 'completed', 'cancelled'));

ALTER TABLE "shipments"
  ADD CONSTRAINT "shipments_status_closed_set" CHECK ("status" IN ('created', 'handed_to_carrier', 'in_transit', 'out_for_delivery', 'delivered', 'failed')),
  ADD CONSTRAINT "shipments_carrier_nonempty" CHECK (length(btrim("carrier")) > 0);

ALTER TABLE "shipment_items"
  ADD CONSTRAINT "shipment_items_quantity_positive" CHECK ("quantity" > 0);

ALTER TABLE "shipment_status_history"
  ADD CONSTRAINT "shipment_status_history_from_status_closed_set" CHECK ("from_status" IS NULL OR "from_status" IN ('created', 'handed_to_carrier', 'in_transit', 'out_for_delivery', 'delivered', 'failed')),
  ADD CONSTRAINT "shipment_status_history_to_status_closed_set" CHECK ("to_status" IN ('created', 'handed_to_carrier', 'in_transit', 'out_for_delivery', 'delivered', 'failed'));

ALTER TABLE "tracking_events"
  ADD CONSTRAINT "tracking_events_type_closed_set" CHECK ("event_type" IN ('shipment_accepted', 'arrived_at_facility', 'departed_facility', 'in_transit', 'out_for_delivery', 'delivered', 'exception', 'correction'));
