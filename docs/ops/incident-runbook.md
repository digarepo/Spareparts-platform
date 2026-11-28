# Incident runbook: fail-closed degradation

The primary objective during dependency failure or abuse is preserving correctness, tenant isolation,
audit truth, and financial safety. Availability loss is preferable to incorrect mutation.

## General rules

1. Do not bypass authentication, authorization, RLS, provider signature verification, idempotency,
   distributed coordination, or rate limiting to restore traffic.
2. Do not mutate authoritative records manually unless a separately approved recovery procedure applies.
3. Do not replay external effects automatically.
4. Preserve logs, audit records, provider references, and incident timeline evidence.
5. Use feature gates only to disable availability of nonessential capabilities, never to select
   alternate business semantics.

## PostgreSQL outage or instability

Symptoms: readiness fails, widespread 503s, migration/RLS checks fail.

- Keep the API fail-closed; `/health/ready` must report unavailable.
- Stop worker execution if job data access cannot establish validated context.
- Do not use Redis or cached data as a substitute for Postgres truth.
- Restore database service or promote a verified replica according to infrastructure procedure.
- After recovery, verify migration status, RLS state, and representative tenant/customer/platform reads.
- Reconcile interrupted payment/provider work only through authoritative inbox/payment records.

## Redis outage or instability

Symptoms: readiness degraded, 503 from rate limiting/coordination-dependent flows, webhook lock unavailable.

- Rate limiting fails closed with 503 rather than bypassing abuse protection.
- Payment webhook processing must not execute duplicate-sensitive work without its coordination boundary.
- Idempotent checkout must rely on authoritative Postgres records; do not treat Redis loss as proof
  that checkout did not occur.
- Restore Redis or credentials, then verify readiness and limiter/lock behavior.
- If abuse is active, prefer controlled unavailability over unlimited mutation traffic.

## Active abuse or rate-limit escalation

- Confirm surface classification and actor scope from safe telemetry.
- Tighten only operational `RATE_LIMIT_*` ceilings or provider/network controls.
- Do not change domain semantics, tenant permissions, payment verification, or inventory rules.
- Disable nonessential public read surfaces through deployment/feature configuration if necessary.
- Keep health endpoints available for orchestration.
- Preserve evidence without logging raw sensitive payloads or secrets.

## Payment-provider outage or conflicting evidence

- Treat provider verification as unavailable or inconclusive, not success.
- Reconciliation must leave payments pending when evidence is inconclusive.
- Reject mismatched amount/currency/reference evidence without mutation.
- Recover interrupted inbox/provider-event processing before scanning payments.
- Never fabricate provider success from timeout, cache, logs, or customer assertion.

## Worker/job failure

- Stop the affected runner; do not continue with missing tenant or actor context.
- Validate tenant context before retrying any job.
- Only retry according to the job's explicit retry policy and retryable error boundary.
- Preserve structured job execution evidence, but use authoritative database state for recovery.

## Observability failure

- Observability is nonessential to correctness. Logging or metrics failure must not stop mutations.
- If telemetry is unavailable, continue authoritative operation while recording the incident externally.
- Do not treat missing telemetry as missing audit truth.

## Recovery checklist

- [ ] Root cause and blast radius identified.
- [ ] Protective controls remained fail-closed.
- [ ] No secret values or sensitive payloads entered logs/tickets.
- [ ] Authoritative database state verified.
- [ ] Redis treated as ephemeral and reinitialized safely.
- [ ] External provider state re-verified where relevant.
- [ ] Follow-up corrective actions assigned.
