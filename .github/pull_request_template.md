## Summary

-

## Verification

- [ ] `npm run check:env-parity`
- [ ] `npx nx run-many -t typecheck,build --all --skip-nx-cache`
- [ ] Relevant tests added or updated

## Audit and observability

- [ ] Reviewed `docs/ops/audit-vs-observability-checklist.md`
- [ ] Sensitive state transitions have authoritative audit records where required
- [ ] Telemetry/logging cannot affect request or job outcomes
