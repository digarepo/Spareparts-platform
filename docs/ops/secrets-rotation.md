# Secrets rotation and revocation plan

Rotation is an operational capability change, never a domain-semantics change. Every rotation must
be auditable through ordinary operational records outside the authoritative business audit stream.

## General rotation procedure

1. Identify the secret, owning system, dependent processes, and rollback window.
2. Create the replacement credential in the provider, secret manager, database, or KMS.
3. Deploy configuration without printing or committing values.
4. Restart or roll affected API/worker processes.
5. Verify readiness (`/health/ready` for API) and one low-risk authenticated operation.
6. Revoke the old credential only after verification.
7. Record rotation date, operator, reason, affected environment, and verification outcome.
8. If verification fails, restore service by rolling back configuration or keeping the prior
   credential active until diagnosis; do not weaken validation to make startup pass.

## Database credentials

- Create the replacement role or password.
- Deploy the new application URL to API/worker.
- Restart and verify readiness plus a tenant-scoped read.
- Revoke the old password/role after all workers and API instances are updated.
- Migration credentials rotate separately from application credentials.

## Redis credentials

- Configure a replacement ACL/password in Redis.
- Update application configuration and roll processes.
- During unavailability, dependent protective controls fail closed. Do not bypass rate limiting,
  locks, or idempotency controls to preserve throughput.
- Remove the old credential after readiness passes.

## JWT signing secrets

- Prefer an overlap-capable deployment if token continuity is required.
- Without overlap, rotation invalidates existing tokens and users must re-authenticate. This is a
  safe availability impact, not data loss.
- Never log token material or token prefixes while diagnosing rotation failures.

## Payment provider credentials

- Rotate dashboard/API credentials according to the provider's procedure.
- Webhook verification secrets must be updated on both provider and API sides. A mismatch must fail
  verification closed; never temporarily disable signature verification.
- Telebirr key rotation requires provider coordination because merchant request signing and callback
  verification can use different key material.
- After rotation, verify server-side status query capability before attempting customer checkout.

## Outbound mail credentials

- Create the replacement Resend API key in the Resend control plane.
- Deploy it without changing `MAIL_PROVIDER` or sender identity semantics, then roll API processes.
- Verify a controlled send records `queued` in `notification_events` before revoking the old key.
- If delivery fails during rotation, governance mutations must not roll back. Delivery evidence
  remains in `notification_events` and operations can relay invitation links manually when needed.

## Object-storage credentials

- Create replacement S3-compatible credentials or rotate the instance/task role assignment.
- Roll API processes and verify a new upload intent plus object-head verification.
- Expect in-flight presigned upload URLs to expire according to their original TTL. Do not extend
  trust beyond the signed intent boundary to preserve an upload.
- Revoke the prior credential only after verification. Object deletion or reaping remains a
  separately governed maintenance operation.

## Emergency revocation

If a secret is exposed:

1. revoke it immediately at the provider/database/Redis control plane;
2. deploy a replacement using the normal procedure;
3. inspect authoritative audit records and provider dashboards for misuse;
4. preserve evidence; do not rewrite or delete audit history;
5. treat logs, chat transcripts, CI output, local files, and shell history as exposure locations.
