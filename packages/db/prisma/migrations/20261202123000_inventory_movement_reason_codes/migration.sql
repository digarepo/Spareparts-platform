-- Durable reason classification for governed inventory stock movements.
ALTER TABLE "stock_movements" ADD COLUMN "reason_code" TEXT;

ALTER TABLE "stock_movements"
ADD CONSTRAINT "stock_movements_reason_code_check"
CHECK (
  "reason_code" IS NULL
  OR "reason_code" IN ('restock', 'correction', 'damage', 'shrinkage', 'return')
);
