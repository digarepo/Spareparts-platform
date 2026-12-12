-- notification_events is an append-only delivery ledger: providers write
-- send outcomes; nothing mutates or removes rows for the app role.
GRANT SELECT, INSERT ON "notification_events" TO spareparts_app;
