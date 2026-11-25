CREATE TABLE "CartStatus" (
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "description" TEXT,
    "isModifiable" BOOLEAN NOT NULL DEFAULT true,
    "isConvertible" BOOLEAN NOT NULL DEFAULT false,
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CartStatus_pkey" PRIMARY KEY ("code")
);

CREATE TABLE "OrderStatus" (
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "description" TEXT,
    "isModifiable" BOOLEAN NOT NULL DEFAULT true,
    "isTerminal" BOOLEAN NOT NULL DEFAULT false,
    "allowsAddressUpdates" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "OrderStatus_pkey" PRIMARY KEY ("code")
);

CREATE TABLE "carts" (
    "id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "currency" TEXT NOT NULL DEFAULT 'ETB',
    "expires_at" TIMESTAMP(3),
    "subtotal_amount" TEXT,
    "total_items" INTEGER DEFAULT 0,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "carts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "cart_items" (
    "id" TEXT NOT NULL,
    "cart_id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "catalog_variant_id" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "observed_unit_price" TEXT NOT NULL,
    "line_total" TEXT NOT NULL,
    "product_name" TEXT NOT NULL,
    "variant_name" TEXT NOT NULL,
    "price_captured_at" TIMESTAMP(3) NOT NULL,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "cart_items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "orders" (
    "id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "currency" TEXT NOT NULL DEFAULT 'ETB',
    "subtotal_amount" TEXT NOT NULL,
    "tax_amount" TEXT NOT NULL,
    "shipping_amount" TEXT NOT NULL,
    "total_amount" TEXT NOT NULL,
    "shipping_address" JSONB NOT NULL,
    "billing_address" JSONB NOT NULL,
    "total_items" INTEGER NOT NULL DEFAULT 0,
    "estimated_ship_at" TIMESTAMP(3),
    "shipped_at" TIMESTAMP(3),
    "delivered_at" TIMESTAMP(3),
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "order_items" (
    "id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "catalog_variant_id" TEXT NOT NULL,
    "inventory_reservation_id" TEXT,
    "quantity" INTEGER NOT NULL,
    "unit_price" TEXT NOT NULL,
    "total_price" TEXT NOT NULL,
    "product_name" TEXT NOT NULL,
    "variant_name" TEXT NOT NULL,
    "variant_attributes" JSONB,
    "pricing_metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "order_items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "cart_status_history" (
    "id" TEXT NOT NULL,
    "cart_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "previous_status" TEXT,
    "new_status" TEXT NOT NULL,
    "changed_by" TEXT,
    "actor_type" TEXT NOT NULL DEFAULT 'user',
    "reason" TEXT,
    "changed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "cart_status_history_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "order_status_history" (
    "id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "previous_status" TEXT,
    "new_status" TEXT NOT NULL,
    "changed_by" TEXT,
    "actor_type" TEXT NOT NULL DEFAULT 'user',
    "reason" TEXT,
    "changed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "order_status_history_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "carts_tenant_id_status_idx" ON "carts"("tenant_id", "status");
CREATE INDEX "carts_tenant_id_customer_id_idx" ON "carts"("tenant_id", "customer_id");
CREATE INDEX "carts_expires_at_idx" ON "carts"("expires_at");
CREATE INDEX "carts_created_at_idx" ON "carts"("created_at");
CREATE INDEX "carts_status_expires_at_idx" ON "carts"("status", "expires_at");
CREATE UNIQUE INDEX "carts_customer_id_tenant_id_key" ON "carts"("customer_id", "tenant_id");
CREATE INDEX "cart_items_tenant_id_catalog_variant_id_idx" ON "cart_items"("tenant_id", "catalog_variant_id");
CREATE INDEX "cart_items_cart_id_idx" ON "cart_items"("cart_id");
CREATE INDEX "cart_items_customer_id_idx" ON "cart_items"("customer_id");
CREATE INDEX "cart_items_price_captured_at_idx" ON "cart_items"("price_captured_at");
CREATE UNIQUE INDEX "cart_items_cart_id_catalog_variant_id_key" ON "cart_items"("cart_id", "catalog_variant_id");
CREATE INDEX "orders_tenant_id_status_idx" ON "orders"("tenant_id", "status");
CREATE INDEX "orders_tenant_id_customer_id_idx" ON "orders"("tenant_id", "customer_id");
CREATE INDEX "orders_customer_id_idx" ON "orders"("customer_id");
CREATE INDEX "orders_created_at_idx" ON "orders"("created_at");
CREATE INDEX "orders_status_idx" ON "orders"("status");
CREATE INDEX "orders_estimated_ship_at_idx" ON "orders"("estimated_ship_at");
CREATE INDEX "orders_shipped_at_idx" ON "orders"("shipped_at");
CREATE INDEX "order_items_tenant_id_catalog_variant_id_idx" ON "order_items"("tenant_id", "catalog_variant_id");
CREATE INDEX "order_items_order_id_idx" ON "order_items"("order_id");
CREATE INDEX "order_items_inventory_reservation_id_idx" ON "order_items"("inventory_reservation_id");
CREATE INDEX "order_items_customer_id_idx" ON "order_items"("customer_id");
CREATE INDEX "cart_status_history_tenant_id_cart_id_idx" ON "cart_status_history"("tenant_id", "cart_id");
CREATE INDEX "cart_status_history_tenant_id_changed_at_idx" ON "cart_status_history"("tenant_id", "changed_at");
CREATE INDEX "cart_status_history_cart_id_changed_at_idx" ON "cart_status_history"("cart_id", "changed_at");
CREATE INDEX "order_status_history_tenant_id_order_id_idx" ON "order_status_history"("tenant_id", "order_id");
CREATE INDEX "order_status_history_tenant_id_changed_at_idx" ON "order_status_history"("tenant_id", "changed_at");
CREATE INDEX "order_status_history_order_id_changed_at_idx" ON "order_status_history"("order_id", "changed_at");

ALTER TABLE "carts" ADD CONSTRAINT "carts_status_fkey" FOREIGN KEY ("status") REFERENCES "CartStatus"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_cart_id_fkey" FOREIGN KEY ("cart_id") REFERENCES "carts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "orders" ADD CONSTRAINT "orders_status_fkey" FOREIGN KEY ("status") REFERENCES "OrderStatus"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "cart_status_history" ADD CONSTRAINT "cart_status_history_cart_id_fkey" FOREIGN KEY ("cart_id") REFERENCES "carts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "order_status_history" ADD CONSTRAINT "order_status_history_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
