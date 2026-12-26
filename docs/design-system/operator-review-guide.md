# Operator review guide — mobile reference implementation

This guide supports physical iPhone review of the mobile-first merchant
reference implementation on the local development server. It is not a
staging deployment and changes no infrastructure.

## What is ready for review

Verified end-to-end through emulated mobile Chromium at 390px, with real
backend mutations against the local development database:

1. Merchant dashboard: task-oriented hierarchy, performance hero,
   attention queue, quick actions, recent orders.
2. Mobile navigation: five-tab bottom navigation (Home, Orders, Sell,
   Inventory, More) with emphasized center Sell, unread indicators,
   permission filtering, back behavior on task screens.
3. Inventory list: cards with prominent available quantity, full
   on-hand/reserved/allocated reconciliation, count evidence, visible
   Sell/Receive/Count actions.
4. Record in-store sale: guided workflow with review before commit,
   transaction-safe retry identity, honest failure states, next actions.
5. Receive stock and physical count: mobile dialogs with merchant
   language.
6. Orders list: human short references, status, time, totals, payment
   and fulfillment badges.
7. Order detail: product-first hierarchy, financial summary, contextual
   primary action pinned above the keyboard area, history and technical
   references under progressive disclosure, destructive action separated.
8. Fulfillment detail: picking workspace identifying products by name
   and variant, contextual transition action, cancel separated.

## Exact commands

On the development machine, in the design worktree:

```
cd /tmp/wt-design
docker compose up -d postgres redis elastic   # if not already running
PORT=3400 npx nx run @spareparts/api:dev &    # API on port 3400
VITE_API_PROXY_TARGET=http://localhost:3400 npx nx run @spareparts/merchant-dashboard:dev -- --port 3401 &
```

IMPORTANT: `VITE_API_PROXY_TARGET` is mandatory in the worktree
topology. Without it the dashboard proxies `/api` to port 3000, which is
the main checkout's older API instance. Contract drift between the two
API processes then surfaces as fail-closed error states on valid data
(the settings page failure of 26 December was exactly this: the older
serializer omits the `logoUrl` key entirely, failing the nullable-but-required
contract key).

Then on the iPhone, connected to the same Wi-Fi network:

```
http://192.168.1.3:3401/
```

(Confirm the machine's current LAN address with `ipconfig getifaddr en0`
if the URL does not load. Vite binds LAN via `host: true`.)

Sign in with the development merchant credentials used for local seed
data (the same account as the E2E merchant fixtures).

## Suggested review path

1. Open the dashboard. Note the daily performance hierarchy.
2. Tap Sell. Record a sale end-to-end, including the review step.
3. Tap Inventory. Check quantity reconciliation on a card. Use Receive
   and Count on any product.
4. Tap Orders. Open an order. Confirm it or move it forward with the
   bottom action. Note the reason requirement.
5. From a confirmed order, use More actions > Prepare fulfillment, then
   open the fulfillment and work it forward.
6. Rotate the phone, use the keyboard in forms, scroll long lists and
   return. Report anything that feels wrong, in any order of priority.

## What to evaluate

- Whether daily counter operations feel fast and obvious.
- Whether product identification is always sufficient.
- Whether quantities reconcile and stock movements are trustworthy.
- Whether error and offline states are honest and recoverable.
- Whether anything still feels like a desktop system shrunk onto a phone.

## Known gaps in this increment

- Fulfillment list is still desktop-pattern cards on mobile.
- Notification preferences, product creation, settings and the remaining
  More modules still use the previous layout.
- Storefront and platform administration are not yet migrated.
- Physical-device keyboard behavior is unverified; emulated verification
  only. This is exactly what the iPhone review is for.
