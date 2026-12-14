ALTER TABLE "Identity" ADD COLUMN "email_verified_at" TIMESTAMPTZ(6);

CREATE TABLE "email_verification_tokens" (
    "id" VARCHAR(26) NOT NULL,
    "token_hash" VARCHAR(64) NOT NULL,
    "identity_id" VARCHAR(26) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "used_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT "email_verification_tokens_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "email_verification_tokens_token_hash_key" UNIQUE ("token_hash"),
    CONSTRAINT "email_verification_tokens_identity_id_fkey" FOREIGN KEY ("identity_id")
        REFERENCES "Identity"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "email_verification_tokens_identity_id_created_at_idx"
    ON "email_verification_tokens"("identity_id", "created_at");
