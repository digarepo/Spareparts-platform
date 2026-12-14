-- Staff profiles: one row per platform account, owner-writable, platform-readable.
CREATE TABLE "staff_profiles" (
    "account_id" TEXT NOT NULL,
    "first_name" TEXT,
    "middle_name" TEXT,
    "last_name" TEXT,
    "phone" TEXT,
    "job_title" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "staff_profiles_pkey" PRIMARY KEY ("account_id"),
    CONSTRAINT "staff_profiles_account_id_fkey"
      FOREIGN KEY ("account_id") REFERENCES "Account" ("id")
      ON DELETE CASCADE ON UPDATE CASCADE
);
