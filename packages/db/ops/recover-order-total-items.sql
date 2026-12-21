-- Review-required recovery procedure for ACC-003.
--
-- Purpose:
--   Correct legacy orders.total_items values so the column means total ordered
--   units (SUM(order_items.quantity)), not the number of order lines.
--
-- Required review before execution:
--   1. Confirm the application fix that writes total_items at order creation
--      is already deployed. Running this while the defective writer is active
--      can produce new incorrect rows after the correction.
--   2. Confirm a current logical backup or point-in-time recovery window.
--   3. Execute as a trusted database operator with a privileged migration or
--      recovery connection. Do not use the web application's least-privileged
--      runtime role.
--   4. Run in a controlled maintenance window. This procedure is idempotent,
--      but it is still a production data mutation.
--
-- The procedure derives every value from authoritative order_items rows. It
-- does not recalculate financial amounts and does not alter order lines.

BEGIN;

CREATE TEMP TABLE order_total_items_recovery_candidates ON COMMIT DROP AS
SELECT
  o.id,
  o.tenant_id,
  o.total_items AS current_total_items,
  COALESCE(SUM(oi.quantity), 0)::integer AS authoritative_total_units,
  COUNT(oi.id)::integer AS authoritative_line_count
FROM orders o
LEFT JOIN order_items oi ON oi.order_id = o.id
GROUP BY o.id, o.tenant_id, o.total_items
HAVING o.total_items <> COALESCE(SUM(oi.quantity), 0)::integer;

SELECT
  COUNT(*) AS mismatch_count,
  COALESCE(SUM(authoritative_total_units - current_total_items), 0) AS net_unit_correction
FROM order_total_items_recovery_candidates;

UPDATE orders o
SET
  total_items = c.authoritative_total_units,
  updated_at = NOW()
FROM order_total_items_recovery_candidates c
WHERE o.id = c.id
  AND o.total_items = c.current_total_items;

DO $$
DECLARE
  remaining_mismatch_count integer;
BEGIN
  SELECT COUNT(*) INTO remaining_mismatch_count
  FROM (
    SELECT o.id
    FROM orders o
    LEFT JOIN order_items oi ON oi.order_id = o.id
    GROUP BY o.id, o.total_items
    HAVING o.total_items <> COALESCE(SUM(oi.quantity), 0)::integer
  ) mismatches;

  IF remaining_mismatch_count <> 0 THEN
    RAISE EXCEPTION 'order total_items recovery incomplete: % mismatches remain', remaining_mismatch_count;
  END IF;
END $$;

SELECT COUNT(*) AS remaining_mismatch_count
FROM order_total_items_recovery_candidates c
JOIN orders o ON o.id = c.id
WHERE o.total_items <> c.authoritative_total_units;

COMMIT;
