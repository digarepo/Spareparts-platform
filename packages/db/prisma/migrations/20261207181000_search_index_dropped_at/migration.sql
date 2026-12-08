-- Governed index cleanup drops the physical projection but never the
-- registry row: the row is permanent operational history and droppedAt
-- records the one-way transition.
ALTER TABLE "search_index_metadata" ADD COLUMN "dropped_at" TIMESTAMP(3);
