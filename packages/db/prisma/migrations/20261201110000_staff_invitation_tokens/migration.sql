CREATE TABLE "staff_invitation_tokens" (
    "id" VARCHAR(26) NOT NULL,
    "token_hash" VARCHAR(64) NOT NULL,
    "identity_id" VARCHAR(26) NOT NULL,
    "account_id" VARCHAR(26) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "used_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "created_by_account_id" VARCHAR(26) NOT NULL,
    CONSTRAINT "staff_invitation_tokens_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "staff_invitation_tokens_token_hash_key" UNIQUE ("token_hash"),
    CONSTRAINT "staff_invitation_tokens_identity_id_fkey" FOREIGN KEY ("identity_id")
        REFERENCES "Identity"("id") ON DELETE CASCADE
);

CREATE INDEX "staff_invitation_tokens_account_id_idx" ON "staff_invitation_tokens"("account_id");
