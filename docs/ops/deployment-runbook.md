# Deployment runbook

This runbook describes the minimum governed deployment sequence for one API environment. It does
not perform a release or enable a feature by itself. Release approval remains governed separately.

## Required operating model

- Use separate database principals for migration/provisioning work and ordinary application traffic.
- Never run migrations, role provisioning, seeds, or RLS bootstrap files with the web application's
  least-privileged database role.
- Production, staging, development, and disposable test environments must not share secrets.
- Do not run development seed scripts against a deployed production-shaped environment.
- Configuration changes are deployment inputs only. They must never change domain semantics.

## Database provisioning

Run these steps with a privileged migration/provisioning connection. The examples temporarily name
that connection `DATABASE_URL` only because the Prisma CLI requires that variable; do not reuse the
application connection string.

1. Apply Prisma migrations:

   ```sh
   DATABASE_URL='<privileged-migration-url>' npm run migrate:deploy --workspace=@spareparts/db
   ```

2. Verify that the Prisma-managed schema has no drift before adding unmanaged RLS objects:

   ```sh
   DATABASE_URL='<privileged-migration-url>' npx prisma migrate diff \
     --config packages/db/prisma.config.ts \
     --from-config-datasource \
     --to-schema packages/db/prisma/schema.prisma \
     --exit-code
   ```

3. Apply every numerically prefixed RLS file in lexical order. The batch is intentionally ordered
   because later policies depend on earlier context, privilege, trigger, and bootstrap objects.

   ```sh
   for policy in packages/db/rls/[0-9]*.sql; do
     DATABASE_URL='<privileged-migration-url>' npx prisma db execute \
       --config packages/db/prisma.config.ts \
       --file "$policy" || exit 1
   done
   ```

   The policy batch can be reapplied during deployment reconciliation. Do not apply only the newest
   file unless a migration-specific incident runbook explicitly says the earlier environment state
   is already proven.

4. Provision the platform and tenant staff role taxonomies in every environment:

   ```sh
   DATABASE_URL='<privileged-provisioning-url>' npx prisma db execute \
     --config packages/db/prisma.config.ts \
     --file packages/db/ops/platform-staff-roles.sql

   DATABASE_URL='<privileged-provisioning-url>' npx prisma db execute \
     --config packages/db/prisma.config.ts \
     --file packages/db/ops/tenant-staff-roles.sql
   ```

   These files are idempotent, but they are not optional. Tenant staff invitations, dashboard access,
   catalog work, order operations, and settings governance fail closed without the tenant taxonomy.
   Platform administration fails closed without the platform taxonomy.

   `platform-staff-roles.sql` is self-contained: it provisions the complete 26-code platform
   permission catalog, the five platform roles, and the full canonical grant matrix in one
   transaction, and aborts with the offending codes if any definition or canonical grant cannot
   be established. After applying it, verify the catalog and matrix before bootstrapping:

   ```sql
   SELECT "scopeCode", count(*) FROM "Permission" GROUP BY 1;
   -- expect: platform = 26, tenant = 20 (after the tenant file runs)

   SELECT "roleCode", count(*) FROM "RolePermission" GROUP BY 1 ORDER BY 1;
   -- expect: platform_admin = 26, platform_auditor = 18, platform_operations = 16,
   --         platform_security_admin = 8, platform_support = 11
   --         tenant_admin = 20, tenant_catalog_manager = 7, tenant_finance = 7,
   --         tenant_inventory_manager = 7, tenant_operations = 12, tenant_owner = 20

   SELECT rp.* FROM "RolePermission" rp
     LEFT JOIN "Permission" p
       ON p.code = rp."permissionCode" AND p."scopeCode" = rp."permissionScopeCode"
    WHERE p.code IS NULL;
   -- expect: 0 rows (no grants referencing missing permissions)
   ```

   Remediating an already partially provisioned database means applying the reviewed,
   corrected file directly with the provisioning principal. When application images are
   already deployed, the ops copies inside those images may be an older revision — never
   remediate by executing the image-internal file. Apply the reviewed file from the
   release source, checksum-verified, through a direct privileged connection or the
   PostgreSQL container (see DIGA-RUNBOOK.md section 18.5 for the container procedure).
   The file only inserts missing rows, corrects canonical role descriptions, preserves
   existing accounts, role assignments, credentials, MFA state and governance history,
   and reports (WARNING, never delete) platform-scoped grants outside the canonical
   matrix by exact role/permission pair. It fails transactionally — leaving the database
   unchanged — on missing definitions, incompatible permission action classifications,
   unestablished canonical grants, or cross-scope platform-role grants.

   Rollback, if ever required, is defined by the difference between a pre-application
   snapshot of the taxonomy tables and the post-application state — never by matching
   the `reason` column or any other free-text field. DIGA-RUNBOOK.md section 18.6
   specifies the snapshot and rollback procedure.

5. Confirm the application role is restricted. It must not own the schema, bypass RLS, or hold the
   migration/provisioning privileges used above.

## Required API configuration

The API validates deployment-critical configuration before Nest bootstrap. Outside local development
and test, startup fails when the deployment-required values are missing. Some existing protective
checks, such as JWT strength and explicit Redis location, apply specifically when `NODE_ENV=production`:

| Variable                    | Required posture                                                                                        |
| --------------------------- | ------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`              | Least-privileged application role using the `postgresql` scheme.                                        |
| `JWT_ACCESS_SECRET`         | At least 32 characters in production.                                                                   |
| `JWT_REFRESH_SECRET`        | At least 32 characters in production and distinct per environment.                                      |
| `REDIS_HOST` or `REDIS_URL` | Explicit Redis location in production.                                                                  |
| `MERCHANT_DASHBOARD_URL`    | Absolute HTTP or HTTPS public merchant-dashboard origin. Used in tenant invitation and lifecycle links. |
| `PLATFORM_ADMIN_URL`        | Absolute HTTP or HTTPS public platform-admin origin. Used in staff invitation links.                    |
| `MEDIA_S3_BUCKET`           | S3-compatible bucket for product media and compliance evidence.                                         |
| `MEDIA_PUBLIC_BASE_URL`     | Absolute HTTP or HTTPS public object base URL used for published product-media reads.                   |

`PORT` is optional and defaults to 3000. Local development intentionally keeps filesystem media
storage and localhost application-link
fallbacks. Those fallbacks are not valid deployed behavior.

### Object storage credentials

The S3 adapter uses the AWS SDK credential chain. Provide environment-specific credentials or an
instance/task role through the deployment platform. Do not commit access keys. When using a non-AWS
S3-compatible service, configure `MEDIA_S3_ENDPOINT` and the correct `MEDIA_S3_REGION` for that
provider.

Compliance evidence is streamed privately through the API after authorization. Published product
media uses the public capability-key posture. Do not make the entire bucket public unless the object
storage design has been reviewed against that boundary.

### Mail provider decision

Choose the outbound mail posture deliberately:

- `MAIL_PROVIDER=resend` delivers real email through Resend. Outside development this requires
  `RESEND_API_KEY` and `MAIL_FROM` at startup. `MAIL_FROM` must be a verified sender for the
  environment.
- Any other `MAIL_PROVIDER` value uses the log provider. This is appropriate for local development
  only unless the deployment intentionally accepts that invitation and lifecycle email will not be
  delivered.

Every send attempt is recorded in `notification_events`. A missing provider key in a deployed Resend
configuration is now a startup error rather than a per-send degradation.

### Payment provider configuration

`PAYMENT_PROVIDER_DRIVER` must name a real provider in production. The sandbox driver is rejected in
production. Configure exactly one provider posture and its secrets:

- Disabled: `PAYMENT_PROVIDER_DRIVER=disabled` explicitly turns online payments off. No provider
  credentials are required; initiation, sessions, webhooks, verification, and reconciliation all
  fail closed while cash on delivery remains available. Use for staging before provider integration.
- Chapa: `CHAPA_PRIVATE_KEY`, `CHAPA_WEBHOOK_SECRET`, `CHAPA_CALLBACK_URL`, and the correct
  `CHAPA_ENVIRONMENT`.
- Telebirr: `TELEBIRR_FABRIC_APP_ID`, `TELEBIRR_APP_SECRET`, `TELEBIRR_MERCHANT_APP_ID`,
  `TELEBIRR_MERCHANT_CODE`, `TELEBIRR_NOTIFY_URL`, and the key material or key-file paths documented
  in `.env.example`.

`PAYMENT_RETURN_ALLOWED_ORIGINS` must contain only the deployed storefront origins allowed for
hosted-checkout browser returns. Production return URLs must be HTTPS.

### Durable order-event worker configuration

PostgreSQL is the authoritative order-event queue. The Release 1 worker runs in the existing API
scheduler host and defaults to enabled when `NODE_ENV=production`; it is not a broker and does not
use Redis for durable work. Set `ORDER_EVENT_DELIVERY_WORKER_ENABLED=false` only as the deliberate
worker rollback or maintenance posture. The interval, initial delay, batch size, concurrency, and
claim lease variables documented in `.env.example` are optional bounded tuning inputs. Do not assign
one shared static `ORDER_EVENT_DELIVERY_WORKER_ID` to multiple replicas; the generated identity is
unique per process start.

Deployment is not complete when only the Prisma migration has run. Apply the ordered RLS batch so
`101-order-event-delivery-policies.sql` is present, then provision the platform role taxonomy. The
latter creates `view:order-event-operations` and `act:order-event-replay` grants for the reviewed
platform roles. Do not start the application build containing the order-event writes before both the
migration and RLS batch have completed: checkout and transition writes correctly fail closed if the
restricted application role cannot write the transactional event row.

### Browser application configuration

Storefront, merchant-dashboard, and platform-admin builds need the public API base URL at build time
through `VITE_API_BASE_URL` unless they are intentionally served behind a same-origin reverse proxy
that forwards `/api`. Keep `CORS_ORIGINS` restricted to the exact deployed browser origins.

## Startup and smoke verification

After configuration and database provisioning:

1. Build the workspace artifacts with the normal Nx build gate.
2. Start the API with `NODE_ENV=production` and the environment secret store injected.
3. Verify startup does not emit `Runtime configuration invalid`.
4. Verify `/health` and `/health/ready` only after PostgreSQL and Redis are reachable.
5. Verify one representative tenant sign-in and one platform sign-in using accounts provisioned for
   the environment. Do not copy local development accounts or passwords.
6. Verify the role taxonomies by exercising a tenant dashboard read and a platform tenant-list read
   under their respective scopes.
7. Verify media upload intent creation in a non-destructive tenant fixture or staging tenant. For
   the S3 adapter, the returned upload URL must point at object storage rather than the API's
   filesystem development transfer endpoint.
8. Verify order-event delivery in a non-production or approved pilot fixture: a recent
   `order_event_worker_heartbeats` row exists, a controlled pending order produces exactly one
   initial merchant inbox entry per authorized recipient, and
   `GET /admin/order-event-deliveries/metrics` returns zero backlog after the worker pass.
9. If Resend delivery is enabled, send one controlled test invitation or lifecycle notification in
   the deployment environment and confirm the `notification_events` row is `queued`.

## Failure rules

- If migration or drift verification fails, stop the deployment. Do not repair production-shaped
  data by hand to make the check pass.
- If an RLS file fails, treat the environment as not deployed. The database is designed to fail
  closed until the complete ordered posture exists.
- If boot-time configuration validation fails, fix the environment and restart. Do not bypass the
  validator or reintroduce localhost fallbacks.
- If role provisioning was missed, apply the role files with the privileged provisioning principal
  and repeat the smoke checks. Do not grant ad hoc permissions directly to individual accounts as a
  substitute for the governed taxonomy.
