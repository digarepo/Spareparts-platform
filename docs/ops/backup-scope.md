# Backup scope

PostgreSQL is the authoritative system of record. Backup scope therefore centers on the complete
database cluster or database, including schema, constraints, triggers, RLS objects, domain tables,
audit tables, provider-event inbox rows, payment records, fulfillment records, and migration state.

## In scope

- PostgreSQL data and schema, including all audit and append-only history tables.
- Migration metadata and applied migration ordering.
- RLS policy definitions, database functions, triggers, constraints, indexes, and supervisory views.
- Deployment configuration needed to reconstruct versions, migration revisions, and non-secret runtime shape.
- Key/version metadata needed to locate externally stored provider keys or KMS objects.

## Explicitly out of scope as authority

- Redis keys, rate-limit counters, cache entries, ephemeral reservations, and distributed locks.
- Secret values. Secrets are rotated/reissued through their owners rather than restored from source control.
- Logs, metrics, traces, or telemetry snapshots.
- Provider-side state that must be re-verified through provider APIs.

Redis loss is an availability/coordination event, not data loss. Redis must never be restored in a
way that causes old idempotency, lock, cache, or reservation state to become authority.

## Backup requirements

1. Use database-consistent snapshots or `pg_dump` taken at a defined point in time.
2. Encrypt backups at rest and restrict access separately from ordinary application credentials.
3. Retain backups according to the deployment environment's recovery-point objective.
4. Record backup time, source database/cluster, schema/migration revision, operator/system, and verification status.
5. Test restoration regularly; an untested backup is not evidence of recoverability.
6. Preserve tenant isolation in restored environments by applying the same RLS policies and roles.
