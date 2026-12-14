CREATE TABLE "policy_deployment_snapshots" (
  "id" TEXT PRIMARY KEY,
  "policy_id" TEXT NOT NULL,
  "deployment_ref" TEXT NOT NULL,
  "actor" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "correlation_id" TEXT NOT NULL,
  "recorded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "snapshot" JSONB NOT NULL,
  CONSTRAINT "policy_snapshot_object" CHECK (jsonb_typeof("snapshot") = 'object'),
  CONSTRAINT "policy_snapshot_identity" CHECK ("snapshot"->>'id' = "policy_id"),
  CONSTRAINT "policy_snapshot_metadata" CHECK (
    length("policy_id") BETWEEN 1 AND 80 AND
    length(btrim("deployment_ref")) BETWEEN 1 AND 200 AND
    length(btrim("actor")) BETWEEN 1 AND 200 AND
    length(btrim("reason")) BETWEEN 1 AND 1000
  )
);
CREATE UNIQUE INDEX "policy_deployment_snapshots_deployment_ref_policy_id_key"
  ON "policy_deployment_snapshots" ("deployment_ref", "policy_id");
CREATE INDEX "policy_deployment_snapshots_policy_id_recorded_at_id_idx"
  ON "policy_deployment_snapshots" ("policy_id", "recorded_at", "id");
ALTER TABLE "policy_deployment_snapshots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "policy_deployment_snapshots" FORCE ROW LEVEL SECURITY;
