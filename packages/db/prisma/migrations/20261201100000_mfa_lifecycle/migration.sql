CREATE TABLE "mfa_enrollments" (
    "id" VARCHAR(26) NOT NULL,
    "identity_id" VARCHAR(26) NOT NULL,
    "secret" VARCHAR(64) NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "enrolled_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "confirmed_at" TIMESTAMPTZ(6),
    "disabled_at" TIMESTAMPTZ(6),
    CONSTRAINT "mfa_enrollments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "mfa_enrollments_identity_id_key" UNIQUE ("identity_id"),
    CONSTRAINT "mfa_enrollments_identity_id_fkey" FOREIGN KEY ("identity_id")
        REFERENCES "Identity"("id") ON DELETE CASCADE
);

CREATE TABLE "mfa_recovery_codes" (
    "id" VARCHAR(26) NOT NULL,
    "identity_id" VARCHAR(26) NOT NULL,
    "code_hash" VARCHAR(255) NOT NULL,
    "used_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT "mfa_recovery_codes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "mfa_recovery_codes_identity_id_fkey" FOREIGN KEY ("identity_id")
        REFERENCES "Identity"("id") ON DELETE CASCADE
);

CREATE INDEX "mfa_recovery_codes_identity_id_idx" ON "mfa_recovery_codes"("identity_id");
