# Observability boundaries

Observability describes system behavior; it never decides behavior. This boundary is enforced through
shared helpers in `packages/observability` and API/worker integration points.

## Requirements

- Logging and metrics failures are contained by `safeObserve` and must not alter request/job outcomes.
- Structured logs include safe mandatory fields: `request_id`, `tenant_id`, `scope`, and `actor_id`.
  Missing or anonymous values are represented as null-safe fields.
- Metric names are snake case and labels are intentionally low-cardinality.
- Tenant identifiers, raw IPs, payment references, secrets, access tokens, and PII are not metric labels.
- In-process baseline metrics are lossy and operational only. They are not audit, billing, financial,
  or correctness evidence.
- Health and readiness are operational signals only. They do not mutate traffic or domain state by themselves.

## Current hooks

- API requests emit count/latency hooks grouped by route class, actor scope, and status class.
- API startup installs a process-wide Nest logger facade that emits JSON lines with mandatory safe
  context while preserving non-interference. Direct test/setup console output is not business telemetry.
- Worker job execution emits structured job logs with validated tenant context.
- Dependency readiness checks expose PostgreSQL and Redis availability through `/health/ready`.
- Metrics can be disabled/no-op through the shared baseline implementation without semantic impact.

## Prohibited uses

- Using metrics/log presence as proof that a payment, order, inventory allocation, shipment, or audit event occurred.
- Letting telemetry exceptions escape request or job execution.
- Adding high-cardinality tenant/user labels that enable reverse inference.
- Using feature gates or telemetry configuration to alter domain meaning.
