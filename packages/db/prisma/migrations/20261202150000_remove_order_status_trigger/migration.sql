-- Order status history is written explicitly by governed application transitions.
-- The legacy trigger duplicated those rows and could not reliably attribute the actor.
DROP TRIGGER IF EXISTS order_status_history_trigger ON orders;
