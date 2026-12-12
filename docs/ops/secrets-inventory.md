# Secrets inventory

Secrets are technical capabilities only. Possession of a secret never creates domain authority;
authorization remains established by authenticated actor context, database constraints, and RLS.

No real secret values may be committed. `.env.example` contains placeholders only. Local `.env`
files are operator-owned and environment-specific.

## Inventory

| Secret / credential                 | Scope and purpose                            | Owner                         | Storage boundary                                  | Rotation impact                                                                 |
| ----------------------------------- | -------------------------------------------- | ----------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------- |
| `DATABASE_URL` application role     | API/worker ordinary DML under RLS            | platform infrastructure owner | environment secret manager                        | brief restart; no domain semantic change                                        |
| migration/admin database URL        | DDL migrations, seeding, restore drills      | database owner                | privileged secret manager, separate from app URL  | coordinated migration window                                                    |
| `REDIS_PASSWORD` or ACL credentials | ephemeral coordination access                | platform infrastructure owner | environment secret manager                        | rolling Redis/client restart; coordination fails closed during outage           |
| `JWT_ACCESS_SECRET`                 | access-token signing/verification            | platform security owner       | environment secret manager                        | existing access tokens become invalid unless overlap strategy is configured     |
| `JWT_REFRESH_SECRET`                | refresh-token signing/verification           | platform security owner       | environment secret manager                        | refresh tokens become invalid; users re-authenticate                            |
| `CHAPA_PRIVATE_KEY`                 | Chapa server API authentication              | payments operations owner     | provider-backed secret manager                    | rotate in Chapa dashboard then update API; no stored payment mutation           |
| `CHAPA_WEBHOOK_SECRET`              | Chapa webhook HMAC verification              | payments operations owner     | environment secret manager and provider dashboard | must rotate both sides together or webhook verification fails closed            |
| `TELEBIRR_FABRIC_APP_ID`            | Telebirr fabric application identifier       | payments operations owner     | configuration/secret manager as required          | provider coordination required                                                  |
| `TELEBIRR_APP_SECRET`               | Telebirr fabric token credential             | payments operations owner     | secret manager                                    | update provider and service together                                            |
| `TELEBIRR_MERCHANT_APP_ID`          | Telebirr merchant application identity       | payments operations owner     | provider configuration                            | provider coordination required                                                  |
| `TELEBIRR_MERCHANT_CODE`            | merchant short code used in order creation   | payments operations owner     | provider configuration                            | provider coordination required                                                  |
| Telebirr merchant private key       | signs Telebirr requests                      | payments operations owner     | file or KMS outside repository                    | key rotation requires provider coordination; old signed requests become invalid |
| Telebirr notification public key    | verifies signed notifications                | payments operations owner     | file or KMS outside repository                    | rotation requires exact provider rollout timing; mismatch fails closed          |
| `RESEND_API_KEY`                    | outbound email delivery through Resend       | platform operations owner     | environment secret manager                        | rotate in Resend then roll API; failed sends remain recorded without rollback   |
| object-storage credentials          | S3-compatible product media/evidence storage | platform infrastructure owner | environment secret manager or instance/task role  | roll API after credential replacement; in-flight presigned uploads may expire   |

## Ownership rules

1. Every secret has exactly one operational owner and one documented purpose.
2. Production, staging, development, and disposable test environments must not share credentials.
3. Payment-provider credentials are server-only and must never be exposed to browser applications.
4. Secrets may be read only at infrastructure/runtime boundaries. Domain and contract packages must
   not read `process.env`.
5. Logs and error messages may name missing configuration keys but must never print values.
6. Disposable test credentials must remain clearly isolated and must never be reused in production.
