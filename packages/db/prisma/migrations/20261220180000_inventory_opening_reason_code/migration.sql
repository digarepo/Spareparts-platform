-- Admit 'opening' as a stock movement reason code for initial stocking at
-- inventory initialization. The existing codes describe later adjustments;
-- initial stocking is semantically distinct and audit data must not
-- misclassify it as a restock.
ALTER TABLE "stock_movements"
DROP CONSTRAINT "stock_movements_reason_code_check";

ALTER TABLE "stock_movements"
ADD CONSTRAINT "stock_movements_reason_code_check"
CHECK (
  "reason_code" IS NULL
  OR "reason_code" IN ('opening', 'restock', 'correction', 'damage', 'shrinkage', 'return')
);
