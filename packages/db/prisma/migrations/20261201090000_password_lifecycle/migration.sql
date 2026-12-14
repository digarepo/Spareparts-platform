-- Password lifecycle: forced-change flag, last-changed timestamp, and a
-- hash-only history table for no-reuse enforcement.
ALTER TABLE "PasswordCredential"
  ADD COLUMN "must_change" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "last_changed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE TABLE "password_histories" (
    "id" TEXT NOT NULL,
    "identity_id" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_histories_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "password_histories_identity_id_fkey"
      FOREIGN KEY ("identity_id") REFERENCES "Identity" ("id")
      ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "password_histories_identity_id_created_at_idx"
  ON "password_histories" ("identity_id", "created_at");
