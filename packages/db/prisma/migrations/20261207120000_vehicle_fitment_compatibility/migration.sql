-- Domain AO: vehicle fitment and part compatibility.
--
-- Vehicles are shared platform reference data, never tenant-owned rows.
-- Part numbers and fitment edges are merchant-asserted accountable data.
-- Customer vehicle selections are mutable convenience state referencing
-- shared definitions; they never create compatibility evidence.
-- Empty-string sentinels on vehicles.generation/market_variant make
-- "unspecified" a single comparable value for uniqueness.

CREATE TABLE "vehicles" (
    "id" TEXT NOT NULL,
    "make" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "generation" TEXT NOT NULL DEFAULT '',
    "year_start" INTEGER NOT NULL,
    "year_end" INTEGER NOT NULL,
    "market_variant" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vehicles_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "vehicles_year_range_check" CHECK ("year_start" <= "year_end")
);

CREATE UNIQUE INDEX "vehicles_make_model_generation_year_start_year_end_market_variant_key"
    ON "vehicles"("make", "model", "generation", "year_start", "year_end", "market_variant");

CREATE INDEX "vehicles_make_model_idx" ON "vehicles"("make", "model");

CREATE TABLE "part_numbers" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "variant_id" TEXT,
    "kind" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "normalized_value" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "part_numbers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "part_numbers_kind_check" CHECK ("kind" IN ('oem', 'aftermarket', 'interchange'))
);

-- Nullable variant_id cannot participate in a plain unique constraint, so
-- product-level and variant-level numbers each get a partial unique index.
CREATE UNIQUE INDEX "part_numbers_product_level_key"
    ON "part_numbers"("tenant_id", "product_id", "kind", "normalized_value")
    WHERE "variant_id" IS NULL;

CREATE UNIQUE INDEX "part_numbers_variant_level_key"
    ON "part_numbers"("tenant_id", "product_id", "variant_id", "kind", "normalized_value")
    WHERE "variant_id" IS NOT NULL;

CREATE INDEX "part_numbers_tenant_id_product_id_idx" ON "part_numbers"("tenant_id", "product_id");
CREATE INDEX "part_numbers_normalized_value_idx" ON "part_numbers"("normalized_value");

CREATE TABLE "fitment_edges" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "vehicle_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "year_start" INTEGER,
    "year_end" INTEGER,
    "source" TEXT NOT NULL,
    "asserted_by" TEXT NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fitment_edges_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "fitment_edges_kind_check" CHECK ("kind" IN ('fit', 'exclusion')),
    CONSTRAINT "fitment_edges_source_check" CHECK ("source" IN ('merchant', 'platform')),
    CONSTRAINT "fitment_edges_year_range_check"
        CHECK ("year_start" IS NULL OR "year_end" IS NULL OR "year_start" <= "year_end"),
    CONSTRAINT "fitment_edges_year_range_pair_check"
        CHECK (("year_start" IS NULL) = ("year_end" IS NULL))
);

-- One assertion per product/vehicle/kind/year-scope. NULLS NOT DISTINCT makes
-- unconstrained edges (null year range) unique per product and vehicle.
CREATE UNIQUE INDEX "fitment_edges_product_vehicle_kind_scope_key"
    ON "fitment_edges"("product_id", "vehicle_id", "kind", "year_start", "year_end")
    NULLS NOT DISTINCT;

CREATE INDEX "fitment_edges_tenant_id_product_id_idx" ON "fitment_edges"("tenant_id", "product_id");
CREATE INDEX "fitment_edges_vehicle_id_kind_idx" ON "fitment_edges"("vehicle_id", "kind");

CREATE TABLE "customer_vehicles" (
    "id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "vehicle_id" TEXT NOT NULL,
    "year" INTEGER,
    "label" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_vehicles_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "customer_vehicles_account_vehicle_year_key"
    ON "customer_vehicles"("account_id", "vehicle_id", "year")
    NULLS NOT DISTINCT;

CREATE INDEX "customer_vehicles_account_id_idx" ON "customer_vehicles"("account_id");

ALTER TABLE "part_numbers"
    ADD CONSTRAINT "part_numbers_product_id_fkey"
    FOREIGN KEY ("product_id") REFERENCES "Product"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "part_numbers"
    ADD CONSTRAINT "part_numbers_variant_id_fkey"
    FOREIGN KEY ("variant_id") REFERENCES "Variant"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "fitment_edges"
    ADD CONSTRAINT "fitment_edges_product_id_fkey"
    FOREIGN KEY ("product_id") REFERENCES "Product"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "fitment_edges"
    ADD CONSTRAINT "fitment_edges_vehicle_id_fkey"
    FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "customer_vehicles"
    ADD CONSTRAINT "customer_vehicles_account_id_fkey"
    FOREIGN KEY ("account_id") REFERENCES "Account"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "customer_vehicles"
    ADD CONSTRAINT "customer_vehicles_vehicle_id_fkey"
    FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
