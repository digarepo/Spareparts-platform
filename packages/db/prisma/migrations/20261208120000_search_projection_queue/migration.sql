-- Transactional outbox for incremental search projection: catalog and
-- fitment mutations upsert one row per affected product inside the same
-- transaction, and the advisory-locked sync sweep drains rows into the
-- active search index. Repeated changes collapse on the product key; the
-- trigger column records the Domain U projection trigger for observability,
-- and attempts/last_error bound poison rows before the governed reindex
-- backstop reconciles them.
CREATE TABLE "search_projection_queue" (
    "id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "enqueued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "search_projection_queue_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "search_projection_queue_product_id_key" ON "search_projection_queue"("product_id");
CREATE INDEX "search_projection_queue_enqueued_at_idx" ON "search_projection_queue"("enqueued_at");
