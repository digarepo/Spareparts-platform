# Web push notification deployment runbook

Audience: platform operator deploying or verifying the Release 1 merchant
notification channels. Application architecture is documented in
`docs/architecture/merchant-notification-channels.md`; this runbook is the
operational procedure.

## 1. Application-side requirements inventory

Everything in this section already exists in the application; nothing here
requires new code.

- Durable inbox: the merchant inbox is always written regardless of channel
  state and is the authoritative fallback surface. Push and SMS only
  interrupt; they never replace the inbox.
- Web Push channel: `web-push` transport implementing the Web Push protocol
  with VAPID. Payloads are fixed minimal lock-screen strings with no buyer
  personal data; deep links are same-origin relative paths.
- Subscription lifecycle: per-device enrollment bound to the authenticated
  recipient, server-side revocation when the provider reports a
  subscription gone (404/410), shared-device re-binding to the most recently
  enrolled account, and expiry timestamps honored when present.
- Edge states handled in the merchant UI: unsupported browser, insecure
  context, iOS requiring Home Screen installation, permission denied with
  recovery guidance, permission dismissed, enrollment failure, and the
  deployment-unconfigured state.
- SMS fallback: escalation-stage only, fake provider in Release 1, per-tenant
  daily cap, cost accounting rows for pilot measurement.

## 2. VAPID key generation (one-time per environment)

Generate a keypair on any operator machine:

```
npx web-push generate-vapid-keys
```

Output:

```
Public Key:  BEl62iUYgUivxIkv69yViEuiBIa40HI...
Private Key: uv9fHaa5WIXn5pTdJHaAZlUfO6FW...
```

Provision the environment:

```
WEB_PUSH_VAPID_PUBLIC_KEY=<public key>
WEB_PUSH_VAPID_PRIVATE_KEY=<private key>
WEB_PUSH_VAPID_SUBJECT=mailto:<operations contact email>
```

Rules:

- The private key is a deployment secret. It lives only in the deployment
  secret store, never in the repository, tickets, or chat.
- The subject must be a `mailto:` address the platform operator controls;
  push services use it to contact the operator about abuse or volume
  issues.
- One keypair per environment is correct. Rotating keys invalidates every
  existing subscription for recipients whose push service strictly verifies
  VAPID identity continuity; treat rotation as a re-enrollment event and
  communicate it to merchants.
- The public key is not secret: the API exposes it to authenticated tenant
  staff at `GET /tenant/push-subscriptions/vapid-key` for subscription
  creation.
- Local and test environments use the documented test-only keys already in
  the repository example configuration. Never use those keys in staging or
  production.

## 3. Post-deployment verification

After deploying with keys configured:

1. `GET /tenant/push-subscriptions/vapid-key` with an authenticated tenant
   session returns `enabled: true` and the public key.
2. Enroll a browser device through the merchant dashboard notification
   preferences surface.
3. Create or transition an order into a state that produces an alert.
4. Confirm within roughly one scheduler interval (about one second plus
   processing): the durable inbox entry exists and the browser receives the
   push event (verify through the browser console service worker log or the
   OS notification).
5. Revoke the subscription in browser settings and trigger a second alert;
   confirm the delivery is suppressed or marked gone and the inbox entry
   still arrives.

## 4. Real-device acceptance procedure

Performed once per deployment environment before declaring notification
readiness. Requires physical devices; do not simulate.

### iPhone (iOS 16.4+)

- [ ] Open the merchant dashboard in Safari.
- [ ] Follow the in-app guidance: Share menu, Add to Home Screen.
- [ ] Open the installed Home Screen app and sign in.
- [ ] Open notification preferences; the surface no longer shows the
      installation guidance because the installed-web-app posture is
      detected.
- [ ] Enroll this device; accept the system permission prompt.
- [ ] Trigger a test order alert from a second session or device.
- [ ] Confirm the lock-screen notification arrives with the fixed minimal
      text (no buyer name, phone, or order details).
- [ ] Tap the notification; confirm the installed app opens the linked
      order detail surface.
- [ ] Deny permission in system settings, trigger another alert, and
      confirm the inbox still records it with no interruption.
- [ ] Re-enroll and confirm recovery.

### Android (Chrome)

- [ ] Open the merchant dashboard in Chrome and sign in.
- [ ] Open notification preferences and enroll this device.
- [ ] Trigger a test order alert.
- [ ] Confirm the notification arrives with the minimal lock-screen text.
- [ ] Tap it; confirm the deep link opens the order detail.
- [ ] Revoke permission in browser site settings; trigger another alert;
      confirm inbox-only delivery and correct suppression.

### Fallback verification

- [ ] With push fully disabled on every device, confirm the in-app
      notification center still records every alert and unread counts are
      correct. The durable inbox is authoritative; push is only an
      interruption channel.

## 5. Merchant onboarding flow

The merchant-facing enablement path is: notification bell in the shell
header shows the unread count; the notification preferences surface
explains per-device opt-in with plain-language guidance for each support
state including the iPhone installation requirement. Nothing in the flow
requires platform operator action per merchant; enrollment is self-service
per device per recipient.

## 6. Failure states and their evidence

| State                              | Behavior                                                    | Evidence boundary                                                   |
| ---------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------- |
| Provider returns subscription gone | subscription revoked server-side; future sends suppressed   | integration-tested                                                  |
| Subscription expired               | expiry timestamp honored; re-enrollment required            | integration-tested                                                  |
| Employee permission revoked        | recipient no longer resolves; no further deliveries         | integration-tested                                                  |
| Push service unavailable           | transient retry with backoff; inbox unaffected              | integration-tested                                                  |
| Device offline                     | provider holds or drops per its policy; inbox authoritative | not measurable without real device; covered by acceptance procedure |
