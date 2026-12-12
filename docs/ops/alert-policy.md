# Alert policy and SLO signals

Domain AE constraint: alerts are signals to humans only. No alert may trigger
automated state changes, remediation hooks, or privilege escalation. Alert
fatigue is a correctness risk, so every alert class is bounded and actionable.

## Alert classes

### 1. Correctness-risk alerts (highest priority)

Signals that a domain invariant may be under pressure. These never mean an
invariant was violated (enforcement fails closed); they mean enforcement
is firing or rejecting unexpectedly often.

| Signal                                                                   | Source                                     | Human response                                                                            |
| ------------------------------------------------------------------------ | ------------------------------------------ | ----------------------------------------------------------------------------------------- |
| Invariant rejection spike (`order_creation_total{result=failure}` ratio) | API metrics                                | Inspect audit records; verify whether client behavior or data drift is driving rejections |
| Idempotency conflict rate rising                                         | API metrics                                | Investigate client retry integration or possible duplicate-submit bugs                    |
| Payment reconciliation mismatch                                          | payments audit surface (`/payments` admin) | Manual reconciliation review; never automated reversal                                    |
| Checkout drift rejection rate                                            | checkout metrics                           | Inspect catalog/pricing deployment timing                                                 |

### 2. Isolation-risk alerts

Signals that cross-tenant or cross-scope access may have been attempted.

| Signal                                              | Source                        | Human response                                                            |
| --------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------- |
| RLS denial rate spike (5xx on tenant-scoped routes) | API metrics + structured logs | Review audit explorer for scope escalation attempts; verify actor binding |
| Authz boundary denials concentrated on one actor    | audit explorer                | Investigate compromised credential or misconfigured client                |
| Unexpected platform-scope reads of tenant data      | audit explorer                | Governance review of the acting staff account                             |

### 3. Availability/performance alerts

| Signal                                                          | Source                                           | Human response                                                 |
| --------------------------------------------------------------- | ------------------------------------------------ | -------------------------------------------------------------- |
| Search unavailable (`search_queries_total{result=unavailable}`) | API metrics                                      | Check Elasticsearch cluster health per search-reindex-playbook |
| HTTP 5xx rate by route class                                    | `http_requests_total`                            | Standard incident runbook                                      |
| p95 latency regression on hot paths                             | `http_request_duration_ms` + perf-smoke evidence | Performance investigation                                      |
| Redis dependency failures                                       | dependency health checks                         | Incident runbook; checkout/idempotency degrade paths           |

## Hard rules (non-negotiable)

1. **No automated remediation.** No alert may restart services, revoke access,
   rotate secrets, reindex, or mutate data automatically. Humans decide.
2. **No governance bypass.** An alert never grants any actor additional
   authority. Incident response uses ordinary IAM and audit paths.
3. **Alerts are descriptive, not authoritative.** A firing alert is a signal
   to inspect authoritative records (audits, database state), never proof of
   what happened.
4. **Bounded cardinality.** Alert labels use only the tenant-safe label set
   (route_class, scope, status_class, result, dependency). No tenant IDs, no
   actor IDs, no customer identifiers in alert metadata.

## SLO signals (descriptive targets)

These inform human prioritization; they are not contractual commitments:

- Storefront search availability: investigate when success ratio < 99% over 1h
- Checkout success ratio: investigate when failure ratio > 2% over 1h
- API 5xx ratio: investigate when > 0.5% over 15m on any route class
- SSR/search p95: investigate when perf-smoke baselines regress > 50%
