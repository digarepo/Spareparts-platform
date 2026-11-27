# Restore drill

The restore drill proves that authoritative state can be reconstructed without replaying external
effects. Run it in an isolated environment with no public provider callbacks and no production DNS.

## Preconditions

- Isolated PostgreSQL instance or disposable restore cluster.
- Isolated Redis instance or no Redis dependency until readiness checks are intentionally tested.
- Copy of the exact application migration revision corresponding to the backup.
- No production payment-provider webhook/callback URLs pointing at the restore environment.
- Privileged restore credentials separate from application credentials.

## Procedure

1. Record the backup identifier, source timestamp, migration revision, and operator.
2. Restore the PostgreSQL backup into the isolated environment.
3. Apply or verify migrations exactly through the normal migration mechanism; do not hand-edit data.
4. Apply all numerically ordered RLS policy files required for the restored schema revision.
5. Verify database objects:
   - critical tables exist;
   - RLS is enabled and forced on tenant-scoped tables;
   - immutability and audit triggers exist;
   - migration status is clean.
6. Start the API with test/restore-environment configuration and non-production provider settings.
7. Verify `/health` and `/health/ready` after dependencies are available.
8. Verify representative reads under explicit actor contexts:
   - tenant visibility is limited to tenant data;
   - customer visibility is limited to owned orders/tracking;
   - platform visibility follows supervisory policy.
9. Verify append-only protections by attempting a prohibited audit/history mutation in a transaction
   that is then rolled back or rejected.
10. Verify payment-related truth by re-reading payment, inbox, escrow, and coverage records. Do not
    resend provider webhooks or re-notify customers.
11. Record pass/fail evidence, inconsistencies, corrective actions, and drill duration.

## External-effect rule

Restoration must not automatically replay provider calls, customer notifications, shipment creation,
payment capture, escrow release, or any other external side effect. External truth is re-verified
explicitly through provider APIs or manual operational processes after the authoritative database is
restored.

## Failure handling

If verification fails, treat the drill as failed. Do not mutate restored business records to make
checks pass. Diagnose schema, migration, role, policy, or data inconsistencies and repeat the drill.
