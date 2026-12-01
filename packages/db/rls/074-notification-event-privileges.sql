-- notification_events: append-only outbound-delivery ledger. Providers
-- INSERT outcomes; operators read via authorized surfaces. No UPDATE/DELETE
-- for the app role so delivery history cannot be rewritten.
GRANT SELECT, INSERT ON "notification_events" TO spareparts_app;
