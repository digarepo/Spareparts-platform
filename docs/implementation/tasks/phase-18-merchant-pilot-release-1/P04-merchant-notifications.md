# P04: Merchant notifications, web push, reminders, and escalation

Status: implemented locally on `lemekina/p04-merchant-notifications` (stacked on P03 `d006c59`); full-suite regression evidence below. Nothing staged or deployed.

## Implemented scope

Release 1 notification scope from the blueprint:

- Persistent merchant notification center with recipient-scoped history, unread counts, single and bulk read marking, and live order status joined at read time.
- Immediate order notifications: the merchant inbox channel is never opening-hours gated and carries the authoritative record of every alert.
- Web Push channel through the mature `web-push` library (3.6.7, years of production use) with VAPID authentication, per-device fanout, per-endpoint acceptance evidence, and automatic disabling on terminal provider rejections (404/410).
- PWA manifest and minimal push service worker. The service worker handles push display and notification clicks only; it performs no fetch caching, so no asset or API cache behavior changes.
- iPhone Home Screen compatibility: platform detection distinguishes unsupported browsers, missing installation, and installed standalone mode; the preferences UI gives explicit Add to Home Screen guidance instead of silently failing.
- Multiple devices per staff account with shared-device reassignment: the browser holds one subscription slot per origin, so enrollment reassigns endpoint ownership to the most recently enrolled account through the bootstrap-owned database function `app.enroll_push_subscription`.
- Sign-out revocation: the sign-out flow best-effort removes the server row matching the browser endpoint (never echoing endpoint material) and releases the browser subscription slot, so the next account on a shared device never inherits alerts.
- Role revocation invalidation: `app.order_action_recipients_for_stage` revalidates recipient authorization at send time inside every claim transaction; revoked or suspended staff are suppressed rather than notified.
- Notification preferences per account: push toggle, reminder and escalation opt-outs, SMS fallback with canonical E.164 phone validation. Initial order alerts are never optional because responding to orders is the merchant's core operational commitment; interruption channels are preference-gated while inbox history is unconditional.
- Operating hours in Africa/Addis_Ababa per tenant, replaced atomically as exactly seven weekday rows. Push and SMS interruptions scheduled outside opening windows shift to the next opening; days without configured rows fail open. Overnight windows are rejected in this release.
- Configurable reminders and escalation: reminder offsets live in operational policy; stage-level recipient pools differ (broader escalation audience) through the database routing function.
- Suppression of obsolete notifications: fanout revalidates order actionability at execution time; confirmation or cancellation before delayed fanout completes without creating a merchant call to action, and pending work suppresses when the order leaves pending.
- SMS fallback adapter with controlled test support: the fake provider records sends inside the completion transaction with cost evidence (amount and currency) in the same transaction as the delivery outcome; rolling per-tenant daily caps suppress rather than fail.
- Delivery failure visibility: outcomes are enumerated and queryable (`push_accepted`, `push_rejected_terminal`, `sms_accepted`, `sms_cap_exceeded`, `sms_not_configured`, `obsolete_order_status`, `recipient_not_authorized`), and existing P03 operations surfaces carry retry and dead-letter evidence.
- Safe deep links: contract-validated same-origin relative paths (`/orders/:id`) only; the service worker rejects anything not starting with `/`.
- Notification data privacy: push payloads contain only stage-fixed copy and the order deep link. No buyer names, phone numbers, order contents, or amounts ever leave for the provider; subscription endpoints and keys never appear in any API response.
- Reads never act: opening a notification marks it read best effort and navigates; order actions happen exclusively on the order workspace. The notification row itself carries explicit next-action guidance derived from live order status.

## Architecture decisions

1. **Interruption gating, not event gating.** Inbox history is unconditional and immediate; opening hours and preferences only gate interruption channels (push, SMS). A merchant can never lose the record of an order by configuring hours or disabling push.
2. **Per-device fanout with per-endpoint evidence.** One `web_push` delivery row per recipient per stage fans out to every active subscription at send time. Acceptance means the provider accepted the push for one endpoint; it never implies device display, reading, or merchant action, and the outcome vocabulary says so.
3. **Bootstrap-owned enrollment function.** Shared-device reassignment crosses account boundaries, which row-level policies cannot express safely. `app.enroll_push_subscription` is bootstrap-owned, validates the caller's tenant boundary from session actor state, and performs the reassignment atomically at the database layer.
4. **SMS cost evidence in the completion transaction.** Cost rows write atomically with delivery completion so a recorded send always carries its cost evidence; caps are rolling 24-hour windows evaluated inside the claim transaction.
5. **Graceful shutdown hardening.** The scheduler now tracks its in-flight pass and awaits it (bounded) during module destruction before marking the worker heartbeat stopped; anything still unfinished recovers through normal lease expiry exactly as a crash would.

## Data model changes

Migration `20261225100000_merchant_notification_channels`:

- `merchant_push_subscriptions`: endpoint (unique), p256dh/auth keys, owning account, device label, user agent, expiration, disable state, last-use timestamp.
- `merchant_notification_preferences`: per-account toggles and canonical E.164 SMS phone.
- `tenant_operating_hours`: per-weekday open/close minutes or closed flag in Africa/Addis_Ababa interpretation.
- `order_event_deliveries.channel` extended with `web_push` and `sms`; `outcome` extended with the P04 vocabulary.
- `notification_events` channels extended for sms cost evidence.

RLS `102-merchant-notification-channel-policies.sql` (14 policies):

- Recipient-ownership policies on preferences and subscriptions (select/insert/update/delete scoped to the session account).
- Tenant-scoped operating hours policies.
- Bootstrap-role enrollment function grant; table grants for the application and bootstrap roles.
- `app.order_action_recipients_for_stage` revalidation function for send-time authorization.

## Authorization implications

- Notification reads are recipient-scoped personal data: any active tenant staff session reads only its own rows; no permission codes are required or sufficient to read another recipient's history. The API additionally filters by explicit recipient id, so even a policy regression cannot leak across recipients.
- Operating hours mutation requires `act:settings`; reads require `view:settings`.
- Push enrollment is self-service for any active tenant staff account; the database function validates the boundary.
- SMS phone numbers are personal recipient data visible only to their owner; they never appear in push payloads, inbox copy, or operations surfaces.

## Acceptance evidence matrix

| Requirement                                                                      | Evidence                                                                                                                                                                                                                                                                                                                        |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Persistent center, unread counts, immediate order alerts                         | `e2e/merchant-notifications.e2e.spec.ts` 10/10 against the restricted role with RLS enforced                                                                                                                                                                                                                                    |
| Channel fanout exactly once per account row, per-device push acceptance evidence | `order-event-channels.integration.spec.ts` 11/11                                                                                                                                                                                                                                                                                |
| Opening-hours scheduling edge cases                                              | `opening-hours.spec.ts` 8/8 (closed days, inside/outside windows, missing weekdays fail open, overnight rejected)                                                                                                                                                                                                               |
| SMS fake provider with cost evidence in one transaction                          | channels integration: `sends escalation sms through the fake provider with cost evidence in one transaction`                                                                                                                                                                                                                    |
| Rolling tenant cap suppression                                                   | channels integration: `suppresses escalation sms when the tenant rolling daily cap is exhausted`                                                                                                                                                                                                                                |
| Recipient revalidation and obsolete suppression                                  | P03 delivery integration suite (revocation, confirmation race, obsolete fanout) unchanged and green                                                                                                                                                                                                                             |
| Graceful shutdown                                                                | `order-event-delivery.scheduler.spec.ts` 5/5 including in-flight drain and post-shutdown pass refusal                                                                                                                                                                                                                           |
| Competing multi-instance claims                                                  | P03 SKIP LOCKED concurrent claim test plus stale-token fencing, unchanged and green                                                                                                                                                                                                                                             |
| iPhone platform detection                                                        | `app/lib/push/index.spec.ts` 4/4                                                                                                                                                                                                                                                                                                |
| Notification center behavior                                                     | `app/routes/notifications.spec.tsx` 4/4 (unread state, next-action guidance, empty state, read-on-open never touches orders)                                                                                                                                                                                                    |
| Browser evidence on the real dev stack                                           | `e2e/merchant/notification-center.spec.ts` 2/2: real order arranged through production API surfaces, worker-delivered inbox alert, bell badge, deep-link navigation without order mutation, preferences and operating-hours surfaces, mobile handset width without horizontal scrolling. Screenshots in `evidence/p04-browser/` |
| Frontline versus senior routing truth                                            | browser evidence signs in as operations staff because initial alerts interrupt the frontline pool by design; owners and admins are escalation or fallback recipients                                                                                                                                                            |
| Deep links are real anchors                                                      | notification rows render as same-origin `Link` anchors so opening works before hydration, with keyboard activation, and through native open-in-new-tab affordances; read marking is a non-blocking side effect                                                                                                                  |

## Verification evidence

- Channels integration suite: 11/11.
- Merchant notifications e2e: 10/10 with the restricted database role.
- Scheduler unit suite: 5/5.
- Opening hours unit suite: 8/8.
- Dashboard notification center spec: 4/4; push detection spec: 4/4.
- End-to-end latency through the real scheduler tick loop including polling: see `order-event-latency.integration.spec.ts` evidence output in the execution register (five-second pilot goal).
- Full API regression and dashboard regression results are recorded in the execution register for the committed file set.

## Deployment requirements

1. Apply migration `20261225100000_merchant_notification_channels` through the normal migration approval flow.
2. Apply `packages/db/rls/102-merchant-notification-channel-policies.sql` in the ordered RLS phase after the migration.
3. Provision VAPID keys per environment (`WEB_PUSH_VAPID_PUBLIC_KEY`, `WEB_PUSH_VAPID_PRIVATE_KEY`, `WEB_PUSH_VAPID_SUBJECT`) through the secret store; without keys web push stays disabled while inbox history keeps working.
4. SMS stays disabled (`SMS_FALLBACK_ENABLED=false`) until a real provider decision exists; the fake provider is for controlled test support only.
5. No infrastructure changes; no new services; the worker remains the in-process scheduler host.

## Rollback considerations

- Application rollback is safe in either direction: the new channels only add delivery rows; the P03-only worker treats unknown channels as dead-letterable but does not break inbox delivery. Database rollback requires dropping the new tables and restoring the channel check constraint, and is not needed for application rollback because the schema additive-only.
- Disabling push at runtime is configuration-only (remove VAPID keys); subscriptions disable automatically on terminal provider rejections.

## Combined provisioning verification

Cross-PR merge-state replay on a scratch database (cross-cutting requirement 1): the union of migrations from dev, PR #162 (`fix/shipment-failed-custody`), P02 (`#174`), P03 (`#175`) and this branch replays cleanly in timestamp order — 72 migrations, zero failures — including #162's `20261222120000` slotting before dev's already-applied `20261222130000/20261222140000` without content conflict. All 64 RLS files (union through `102`) apply cleanly in numeric order, and the ops provisioning chain (reference data, tenant roles, platform roles) completes on top. No migration timestamp or RLS numbering collisions exist anywhere in the four-PR union; domain ownership keeps the files independent by construction. Ops provisioning files are byte-identical across branches.

## Known limits

- iOS push requires the installed Home Screen PWA; there is no browser-tab fallback on iOS. The in-app notification center remains the authoritative record on every platform.
- Provider acceptance is not device delivery; operating system battery management can delay or drop display. This is documented in the UI copy rather than hidden.
- Exactly-once external send is impossible without provider idempotency keys; crash windows can produce a duplicate push or SMS. The inbox remains exactly-once, and the user-visible copy is stage-fixed so duplicates are benign rather than misleading.
- Overnight operating windows are rejected in this release.
- Real SMS provider integration is out of scope for Release 1 pending a provider decision.
