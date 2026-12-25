# Merchant notification channels | P04 architecture authority

Status: Release 1 implementation authority for merchant-facing alerting.
Extends: `docs/architecture/order-event-delivery.md` (P03 durable substrate).

## Problem and scope

P03 built the durable queue: order events, staged deliveries, the merchant
inbox table, retries, dead letters, and platform operations. P04 turns that
substrate into a merchant-facing alerting system:

- a persistent merchant notification center with unread counts, history,
  read state, and safe order deep links;
- an opt-in web push channel with subscription lifecycle management;
- opening-hours-aware interruption scheduling in `Africa/Addis_Ababa`;
- role-tiered escalation routing to alternate authorized staff;
- a prepared SMS fallback adapter behind deployment configuration with an
  approved fake provider only;
- delivery failure visibility, cost tracking, and honest state distinctions.

Out of scope for Release 1: marketing notifications, buyer-facing
notifications, payment-provider events, real SMS provider credentials, and
any exactly-once guarantee for external channels.

## State honesty: acceptance, delivery, read, action

These four states are never conflated:

1. **Provider acceptance** means the push service or SMS provider accepted
   the HTTP request. It says nothing about the device.
2. **Device delivery** is never observable by this platform for web push
   and is therefore never claimed. Push outcomes record acceptance only.
3. **Read** means the recipient opened the notification entry in the
   dashboard. Read state never mutates order state.
4. **Action** means a governed order transition (confirm, prepare, hand
   over, cancel) committed through the order endpoints with the actor's own
   permission. Opening an alert can never confirm an order. Escalation is
   triggered by missing required action (the order no longer being in a
   state that needs action), never by unread status alone.

## Channel model

`order_event_deliveries.channel` extends to three values:

| Channel          | Purpose                                 | Opening-hours gated | Durable record            |
| ---------------- | --------------------------------------- | ------------------- | ------------------------- |
| `merchant_inbox` | Persistent in-app history entry         | never               | yes (the entry itself)    |
| `web_push`       | Active interruption on enrolled devices | yes                 | delivery row only         |
| `sms`            | Escalation-stage fallback interruption  | yes                 | delivery row + cost event |

A delivery row remains unique per (event, recipient account, channel,
stage). Push subscriptions are per device, but the `web_push` delivery row
is per account: at execution time the worker fans out to the account's
currently active subscriptions. Devices enrolled after fan-out therefore
still receive the alert, and dead endpoints invalidate themselves without
changing the durable plan.

The inbox channel is never opening-hours gated because it is silent
history, not an interruption. Push and SMS are gated because they interrupt
a person. This separation is deliberate: a merchant who opens the dashboard
at midnight still sees the complete truthful order history.

## Escalation routing pools

Tenant roles holding `act:orders` are `tenant_owner`, `tenant_admin`, and
`tenant_operations`. The pilot routing policy treats these as two tiers:

- **Frontline pool**: accounts holding `act:orders` through
  `tenant_operations` (or any non-owner, non-admin role). Initial and
  reminder stages target this pool.
- **Senior pool**: accounts holding `act:orders` through `tenant_owner` or
  `tenant_admin`. Escalation targets this pool as the alternate staff tier.

If either pool is empty, that stage falls back to the full authorized pool.
Alerts are never dropped because a tenant has an unusual role layout; the
tiering only reorders who is interrupted first. Recipient resolution stays
inside bootstrap-owned security-definer SQL functions
(`app.order_action_recipients_for_stage`) so the logic is enforced at the
data layer and stays callable only by the internal system actor. Escalation
revalidates eligibility at execution time exactly like every other stage.

## Opening hours in Africa/Addis_Ababa

Tenant operating hours live in `tenant_operating_hours`: up to seven rows
per tenant keyed by ISO weekday (1 = Monday to 7 = Sunday), each carrying
open/close minutes-since-midnight in the fixed pilot timezone
`Africa/Addis_Ababa`, or a closed flag. All pilot merchants operate in
Addis Ababa; multi-timezone support is explicitly out of scope.

Scheduling rule for push/SMS deliveries: compute `occurredAt + offset` for
the stage; if that instant falls outside the tenant's open windows, shift
it forward to the next opening instant. Stages may converge on the same
opening instant (for example an order placed at 02:00 for a shop opening
at 08:00 yields initial, reminder, and escalation all at 08:00); ordering
is preserved and obsolete-work suppression prevents noise. A tenant without
any configured rows is treated as always open so alerts are never silently
delayed by missing configuration.

Offsets remain deployment-configurable through operational policy constants
(`ORDER_NOTIFICATION_REMINDER_OFFSET_MS`, `ORDER_NOTIFICATION_ESCALATION_OFFSET_MS`)
with the pilot defaults of 5 and 15 minutes. No notification timer ever
cancels an order; cancellation remains a governed actor decision.

## Web push

### Subscription lifecycle

`merchant_push_subscriptions` rows are account-scoped (not tenant-scoped):
one browser subscription serves every tenant the account belongs to. Rows
carry the endpoint (unique), the `p256dh` and `auth` secrets, an optional
user-editable device label, user agent evidence, timestamps, and disable
state.

Shared-device semantics: a browser admits exactly one push subscription
per origin. When a different account subscribes on the same browser, the
endpoint is identical, so subscription upsert reassigns endpoint ownership
to the most recent subscribing account. Sign-out performs a best-effort
server-side unsubscribe plus browser `pushManager.unsubscribe()`. When
tenant staff access is revoked, delivery-time recipient revalidation (P03)
suppresses the send; the subscription row itself remains valid for any
other tenants the account still serves, which is correct because the row
represents a device, not an authorization.

Worker-side invalidation: push service responses of 404/410 mark the
subscription disabled with reason evidence; other 4xx responses disable
with a diagnostic reference; 5xx and network failures are transient and
retry through the normal delivery-row backoff. Disabled subscriptions are
visible to their owner with recovery guidance.

### Payload privacy

Lock-screen content is fixed and minimal per stage, for example
"New order needs confirmation", "Reminder: order still needs action",
"Urgent escalation: order still needs action". Payloads never include
buyer names, phone numbers, item details, or amounts. The deep link is a
relative application path `/orders/<order-id>` constructed server-side;
clients never interpolate untrusted input, and the service worker only
navigates to same-origin relative paths. Order id references are internal
ULIDs already visible to every authorized recipient.

### Provider and keys

The adapter uses the `web-push` library implementing the Web Push protocol
with VAPID. Keys come from deployment configuration
(`WEB_PUSH_VAPID_PUBLIC_KEY`, `WEB_PUSH_VAPID_PRIVATE_KEY`,
`WEB_PUSH_VAPID_SUBJECT`); the public key is exposed to authenticated
tenant staff for subscription creation. Local and test environments use
checked-in documented test-only keys. Actual iPhone delivery remains
unverified until a real-device test succeeds; iOS requires installation to
the Home Screen (iOS 16.4+) before push permission can be granted, which
the installation guidance explains.

## SMS fallback (prepared, fake provider only)

SMS is escalation-stage only in the pilot because it is costly and the
escalation stage is exactly where urgency justifies cost. A send requires
all of:

1. deployment configuration `SMS_FALLBACK_ENABLED=true` and a configured
   provider (`SMS_FALLBACK_PROVIDER=fake` in every Release 1 environment);
2. the recipient account's own preference opt-in with a validated E.164
   phone number stored in `merchant_notification_preferences`;
3. headroom under the per-tenant daily send cap
   (`SMS_TENANT_DAILY_LIMIT`, default 20).

The fake provider implements the same adapter interface as a future real
provider (send returns acceptance reference or throws transient/permanent
failure) and records every attempt in `notification_events` with channel
`sms`, a cost amount and currency column pair added for cost tracking.
Cost accounting exists so the pilot can measure what real SMS would cost;
no real SMS leaves the platform in Release 1. Operational alerts are
strictly separated from marketing by the alert `kind`; no marketing
sender exists.

## Preferences

`merchant_notification_preferences` is one row per account, created lazily
with safe defaults: push enabled, reminders enabled, escalation enabled,
SMS fallback disabled with no phone. Operational order alerts have no
master off switch because responding to orders is the merchant's core
commitment; the inbox history exists regardless of preference state.
Preferences only govern interruption channels and stages.

## Merchant-facing API

All routes are tenant-scoped personal-data surfaces: they expose only the
authenticated recipient's own rows, enforced by RLS plus explicit
recipient predicates. Reading them requires an active tenant session, not
`act:orders`, because the data is personal; acting on orders remains
permission-gated on the order endpoints.

- `GET /tenant/notifications` — paginated history, newest first, joining
  current order status so stale alerts render the live state.
- `GET /tenant/notifications/unread-count` — cheap bounded count.
- `POST /tenant/notifications/:entryId/read` and
  `POST /tenant/notifications/read-all` — read state only.
- `GET/PATCH /tenant/notification-preferences` — own row.
- `GET/POST/DELETE /tenant/push-subscriptions` — own devices;
  `GET /tenant/push-subscriptions/vapid-key` exposes the public key.
- Operating hours extend the existing tenant settings surface
  (`view:settings`/`act:settings`).

Rate limits classify these routes with other tenant API surfaces; no new
abuse lane is needed because mutations are small recipient-scoped writes.

## PWA and service worker

No service worker existed before this change (audit finding: the merchant
dashboard shipped none; `web-streams-polyfill.js` and `streams-activate.js`
are unrelated streaming polyfills). The new service worker is deliberately
minimal: it handles `push` and `notificationclick` events only and
performs no fetch caching, so no cache behavior changes for any existing
asset or API traffic. The web app manifest enables Add-to-Home-Screen
installation required by iOS push.

## Worker extraction seam

The worker stays in the API process (P03 host decision) but P04 hardens
the extraction seam:

- channel execution lives behind a narrow executor interface
  (`execute(claim) -> outcome`), one implementation per channel;
- orchestration (fan-out, claiming, retry fencing, heartbeats) is
  channel-agnostic and has no knowledge of push/SMS internals;
- executors receive only the claimed row plus injected ports (subscription
  reader, push transport, sms transport, clock), so an independent worker
  service can host the same implementations without contract changes;
- all durable state transitions already go through the shared PostgreSQL
  tables, so multiple hosts (API replicas today, a separate worker
  tomorrow) coordinate through claims rather than configuration.

Extraction therefore requires deployment plumbing only: a new process
entrypoint importing the same module, not a redesign.

## Failure visibility and operations

The existing platform operations surface (metrics, dead letters, replay)
covers the new channels unchanged because delivery rows are channel-
agnostic. Per-device failure detail lives on the subscription rows
(disabled state plus diagnostic references). SMS attempts appear in
`notification_events`. The honest outcome vocabulary:

- `inbox_persisted` — durable history written;
- `push_accepted` — at least one endpoint accepted the payload;
- `no_active_subscription` — completed, nobody could be interrupted;
- `sms_fallback_disabled`, `sms_cap_exceeded`, `sms_not_configured` —
  completed without SMS by policy, not by error;
- `recipient_ineligible`, `obsolete_order_status` — suppressed;
- `transient_failure`, `dead_lettered` — retry/dead path.

## Security and privacy posture

- RLS 102 forces row-level security on all new tables. Recipients manage
  only their own subscriptions, preferences, and read state. Tenants manage
  their own operating hours through `act:settings`. The system actor
  performs worker reads/writes. Platform actors receive read-only
  operational visibility consistent with the P03 operations boundary.
- Push endpoint URLs and subscription secrets are device credentials:
  they are never exposed to other accounts, never logged, and excluded
  from every list projection except the owner's own device view.
- SMS phone numbers are recipient-provided staff contact data, protected
  by the same recipient-scoped RLS and never included in notification
  payloads or queue rows beyond the delivery execution path.

## Rollback

`ORDER_EVENT_DELIVERY_WORKER_ENABLED=false` pauses all channels as before.
Additionally `WEB_PUSH_ENABLED=false` and `SMS_FALLBACK_ENABLED=false`
disable the new channels independently while inbox delivery continues.
The migration is additive except for widening the delivery channel CHECK
constraint, which is backward compatible with existing rows.
