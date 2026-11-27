-- AlterTable
ALTER TABLE "fulfillments" ADD COLUMN "fulfillment_method" TEXT NOT NULL DEFAULT 'carrier_delivery';

-- CreateTable
CREATE TABLE "buyer_receipt_confirmations" (
    "id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "note" TEXT,
    "confirmed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "buyer_receipt_confirmations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "buyer_receipt_confirmations_order_id_key" ON "buyer_receipt_confirmations"("order_id");

-- CreateIndex
CREATE INDEX "buyer_receipt_confirmations_tenant_id_confirmed_at_idx" ON "buyer_receipt_confirmations"("tenant_id", "confirmed_at");

-- CreateIndex
CREATE INDEX "buyer_receipt_confirmations_customer_id_idx" ON "buyer_receipt_confirmations"("customer_id");

-- AddForeignKey
ALTER TABLE "buyer_receipt_confirmations" ADD CONSTRAINT "buyer_receipt_confirmations_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
