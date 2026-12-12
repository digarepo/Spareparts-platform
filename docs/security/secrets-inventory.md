# Secrets inventory and rotation plan (SEC13-060)

Scope: every secret-bearing capability in the MVP. Non-secret configuration
(hosts, ports, public URLs, rate limits, feature flags) is excluded by design —
those values carry no authority.

**Environment separation rule:** every secret below must be distinct per
environment (dev / stage / prod). Sharing a secret across environments is a
defect: a dev leak must not yield prod authority.

## Register

| Secret                                                                                     | Purpose                                                                                | Owner    | Scope of effect                             | Envs                | Rotation                  | Revocation procedure                                                                                                      |
| ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- | -------- | ------------------------------------------- | ------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                                                             | Postgres `spareparts_app` role; all reads/writes (RLS-gated per actor context)         | platform | All tenant, customer, order, payment data   | all                 | Quarterly or on suspicion | Rotate DB password; issue new URL; rolling restart API; old credential revoked at DB                                      |
| `POLICY_DEPLOYMENT_DATABASE_URL`                                                           | Append-only policy-snapshot recorder (separate trusted connection, never the web role) | platform | `policy_deployment_snapshots` writes        | deployment pipeline | Per release cadence       | Rotate recorder credential; recorder fails closed without it — no runtime impact                                          |
| `SEED_DATABASE_URL`, `TEST_DATABASE_URL`                                                   | Privileged e2e seed/read connections                                                   | platform | Test database only                          | dev                 | On change of seed owner   | Dev-only; rotate local/test Postgres credentials                                                                          |
| `REDIS_URL`, `REDIS_PASSWORD`                                                              | Redis auth (rate-limit counters, idempotency)                                          | platform | Abuse-control state only                    | all                 | Quarterly                 | Rotate password; rolling restart; counters reset (fail-closed 503 until reachable — acceptable)                           |
| `JWT_ACCESS_SECRET`                                                                        | Access-token + `mfa_challenge` ticket signing                                          | platform | Session tokens + MFA tickets for all scopes | all                 | Quarterly                 | Rotate → all access tokens and in-flight MFA tickets invalidate; users re-login. Acceptable forced sign-out on compromise |
| `JWT_REFRESH_SECRET`                                                                       | Refresh-token signing                                                                  | platform | Session renewal for all scopes              | all                 | Quarterly                 | Rotate → all refresh families invalidate; forced re-authentication                                                        |
| `PAYMENT_WEBHOOK_SECRET`                                                                   | Sandbox provider webhook HMAC                                                          | platform | Sandbox payment event verification          | dev/sandbox only    | Per deploy                | Rotate in sandbox config; unverified webhooks reject (no financial effect — provider truth only)                          |
| `CHAPA_PRIVATE_KEY`                                                                        | Chapa API calls (payment initiation/verification)                                      | payments | Chapa session creation + verify             | prod/stage          | Provider console          | Rotate in Chapa dashboard; update env; in-flight sessions still verify by tx_ref                                          |
| `CHAPA_WEBHOOK_SECRET`                                                                     | Chapa webhook HMAC verification                                                        | payments | Chapa event authenticity                    | prod/stage          | Provider console          | Rotate in Chapa dashboard; window of rejected events tolerated (reconciliation re-verifies)                               |
| `TELEBIRR_APP_SECRET`, `TELEBIRR_MERCHANT_APP_ID`, `TELEBIRR_MERCHANT_CODE`                | Telebirr API auth                                                                      | payments | Telebirr session creation                   | prod/stage          | Provider console          | Rotate via Telebirr/Fabric portal; update env                                                                             |
| `TELEBIRR_PRIVATE_KEY` (`_PATH`), `TELEBIRR_PUBLIC_KEY` (`_PATH`), `TELEBIRR_CA_CERT_PATH` | Request signing + mTLS/key material for Telebirr                                       | payments | Signed Telebirr payloads                    | prod/stage          | Provider rotation         | Reissue keypair with provider; deploy new key path/inline value atomically                                                |
| `MEDIA_UPLOAD_SECRET`                                                                      | HMAC signing of media upload intents                                                   | platform | Authorizes direct-to-storage uploads        | all                 | Quarterly                 | Rotate → outstanding intents expire naturally; new intents signed with new key                                            |
| `RESEND_API_KEY`                                                                           | Outbound mail via Resend                                                               | platform | Transactional email sending                 | all                 | Quarterly                 | Rotate in Resend console; deploy; mail failures never propagate (send status only)                                        |
| `POSTGRES_PASSWORD`                                                                        | Local compose Postgres superuser                                                       | platform | Local dev DB                                | dev only            | n/a                       | Dev-only; not used by services at runtime                                                                                 |
| S3 credentials (SDK chain)                                                                 | `MEDIA_S3_BUCKET` object storage when enabled                                          | platform | Media binaries                              | prod                | Provider policy           | Standard AWS key/instance-profile rotation; bucket policy denies public write                                             |

## Notes

- `JWT_ACCESS_SECRET` double-duties as the `mfa_challenge` ticket signing key
  (`auth.service.ts` derives the ticket secret from it). Rotating it therefore
  invalidates sessions and pending MFA challenges together; if dedicated
  separation is later required, introduce `MFA_TICKET_SECRET` in a governed change.
- TOTP enrollment secrets and recovery-code hashes live in the database
  (`mfa_enrollments`, `mfa_recovery_codes`), not env — they rotate through the
  governed enrollment/reset flows, not secret management.
- Webhook secrets fail closed: an unverifiable signature rejects the event and
  reconciliation re-verifies against the provider, so rotation windows never
  admit forged truth.
- `.env` is gitignored; `.env.example` carries names and placeholders only.
  No secret value may appear in logs, error responses (masked at 5xx), or the
  audit feed (projections exclude credentials by contract).
