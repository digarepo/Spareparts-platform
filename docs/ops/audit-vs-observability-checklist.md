# Audit versus observability separation checklist

Use this checklist for every API, worker, integration, or schema change.

## Audit truth

- [ ] Sensitive state transitions are represented by authoritative database records where required.
- [ ] Audit records are append-only or otherwise protected by database constraints/triggers.
- [ ] Tenant, actor, scope, correlation, timestamp, and transition meaning are explicit where applicable.
- [ ] RLS and database privileges protect audit data independently of application behavior.
- [ ] Financial, payment, inventory, order, fulfillment, shipment, and delivery truth remains in Postgres.

## Observability

- [ ] Logs, metrics, traces, and health signals are descriptive only.
- [ ] Telemetry failure cannot alter HTTP responses, job outcomes, provider verification, or mutations.
- [ ] Metric labels are low-cardinality and do not include tenant IDs, raw IPs, secrets, payment references, or PII.
- [ ] Logs contain safe context (`request_id`, `tenant_id`, `scope`, `actor_id`) without secret values.
- [ ] Missing telemetry context degrades to null-safe fields rather than throwing.

## Boundary checks

- [ ] No code uses a metric, log line, cache entry, Redis key, or health signal as authority.
- [ ] Redis contains coordination/derived data only and never replaces audit truth.
- [ ] Retry or replay re-reads authoritative state rather than trusting cached payloads.
- [ ] Security controls fail closed without mutating domain state.
- [ ] Incident or restore procedures do not replay external effects automatically.

## Review questions

1. If all logs and metrics were lost, would business truth remain intact?
2. If telemetry incorrectly reports success, could the system perform a wrongful mutation?
3. If Redis were flushed, could an attacker or retry cause duplicate external effects?
4. If a tenant ID appeared in metrics, could behavior or volume be reverse-inferred?
5. Is every irreversible or sensitive action reconstructable from authoritative records?

The expected answers are yes to questions 1 and 5, and no to questions 2, 3, and 4. Any other result is a release blocker until remediated.
