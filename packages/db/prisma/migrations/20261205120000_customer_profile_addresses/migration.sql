-- Customer self-service profile preferences and reusable delivery addresses.
-- These rows are mutable present-day customer data. Orders continue to store
-- immutable JSON address snapshots and are never rewritten from these tables.

CREATE TABLE "customer_addresses" (
    "id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "recipient_name" TEXT NOT NULL,
    "recipient_phone" TEXT NOT NULL,
    "country" TEXT NOT NULL DEFAULT 'ET',
    "city" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "subcity" TEXT,
    "woreda" TEXT,
    "street" TEXT NOT NULL,
    "delivery_notes" TEXT,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_addresses_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "customer_addresses_country_ethiopia_check" CHECK ("country" = 'ET'),
    CONSTRAINT "customer_addresses_recipient_phone_e164_check"
        CHECK ("recipient_phone" ~ '^\+251[79][0-9]{8}$')
);

CREATE TABLE "customer_profiles" (
    "account_id" TEXT NOT NULL,
    "display_name" TEXT,
    "phone" TEXT,
    "default_address_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_profiles_pkey" PRIMARY KEY ("account_id"),
    CONSTRAINT "customer_profiles_phone_e164_check"
        CHECK ("phone" IS NULL OR "phone" ~ '^\+251[79][0-9]{8}$')
);

CREATE INDEX "customer_addresses_account_id_archived_at_created_at_idx"
    ON "customer_addresses"("account_id", "archived_at", "created_at");

CREATE INDEX "customer_profiles_default_address_id_idx"
    ON "customer_profiles"("default_address_id");

ALTER TABLE "customer_addresses"
    ADD CONSTRAINT "customer_addresses_account_id_fkey"
    FOREIGN KEY ("account_id") REFERENCES "Account"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "customer_profiles"
    ADD CONSTRAINT "customer_profiles_account_id_fkey"
    FOREIGN KEY ("account_id") REFERENCES "Account"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "customer_profiles"
    ADD CONSTRAINT "customer_profiles_default_address_id_fkey"
    FOREIGN KEY ("default_address_id") REFERENCES "customer_addresses"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
