# Operator review guide — mobile reference implementation

This guide supports physical iPhone review of the mobile-first merchant
reference implementation on the local development server. It is not a
staging deployment and changes no infrastructure.

## Access

On the development machine, in the design worktree:

```
cd /tmp/wt-design
docker compose up -d postgres redis elastic   # if not already running
PORT=3400 npx nx run @spareparts/api:dev &    # API on port 3400
VITE_API_PROXY_TARGET=http://localhost:3400 npx nx run @spareparts/merchant-dashboard:dev -- --port 3401 &
```

IMPORTANT: `VITE_API_PROXY_TARGET` is mandatory. Without it the dashboard
proxies to port 3000, the main checkout's older API, and contract drift
surfaces as fail-closed error states on valid data.

On the iPhone, pick the URL matching your network:

- Same Wi-Fi: `http://192.168.1.3:3401/`
- iPhone hotspot: `http://172.20.10.3:3401/` (can change per session;
  confirm with `ipconfig getifaddr en0` on the Mac)
- Tailscale installed on the phone: `http://100.122.142.60:3401/`
  (stable across network switches)

Sign in with `owner-1796129678@merchant-a.test` / `E2eDevPassword123!`.
If the screen ever goes blank white during review, pull-to-refresh almost
always recovers it (active development hot-reloads into open sessions).
A repeated failure on one specific screen is a real defect; report it.

## Iteration-02 acceptance checklist

What changed since the first review round, with what to check:

1. Floating navigation: the tab bar now floats above content with the
   emphasized center Sell action. Check it does not overlap content at
   the bottom of long lists and feels reachable one-handed.
2. Dashboard hero: performance summary with integrated refresh (no more
   full-width refresh control). Pull or tap refresh and confirm numbers
   update. Revenue now counts cash-on-delivery collections: the ETB
   1,500 you saw missing in the first round should now appear.
3. Orders list and detail: orders lead with the product, variant and
   quantity instead of codes. Check an order with several items.
4. Confirm then cancel: confirm an order, start preparation, then try
   to cancel the order. It must refuse with guidance to cancel the
   fulfillment first. This is the new protection, not a bug.
5. Sell from inventory: on any inventory card, tap Sell. The sale
   workspace opens with that product already selected. Complete a sale
   with the optional counter reference filled in.
6. Receive stock: Dashboard quick action or inventory action opens a
   guided flow (select product, quantity, review, done). Complete one
   and confirm the on-hand quantity increases.
7. Count stock: guided count flow. Enter a count that differs from the
   recorded quantity. The discrepancy must be shown honestly; count
   evidence never changes stock by itself.
8. Notifications: alerts now name the order reference and the product,
   and state the next action. Only newly arriving alerts do this; older
   rows keep their original generic text permanently.
9. Failure recovery: if any section fails to load, it must offer Try
   again. Settings specifically dead-ended in the first round; it now
   recovers.

## Overnight-program additions

10. VAT price entry: open any product, edit pricing. The amount field now
    has Includes VAT and Before VAT segments with a live breakdown.
    Enter 200 in Includes VAT mode: you should see before-VAT 173.91,
    VAT 26.09, customer 200.00. Switch to Before VAT: the entry converts
    to 173.91 and the customer price stays 200.00 (no double tax). The
    same entry appears when adding a product.
11. Branding: the LM monogram (navy L, amber M) appears on sign-in, the
    sidebar footer and the bottom of the More page. The browser tab
    icon is the amber mark. Everything says LeMekina; nothing should
    say Spareparts.
12. Order financial truth: open order M7E8BM (total 276.09). Its
    breakdown must carry an inconsistency note instead of pretending
    the arithmetic is clean. Newer orders show merchandise, included
    VAT and delivery lines that add up exactly.
13. Storefront at `/` on port 3402 (same device URLs, different port):
    search now shows real products instead of endless placeholders, and
    products without photos show a clean package placeholder instead of
    broken image icons.
10. Appearance: More page has the appearance selector. Toggle dark mode
    and move through the main surfaces.

## Suggested review path

1. Open the dashboard. Note the attention queue and performance hero.
2. Tap Sell. Record a sale end-to-end, including the review step.
3. Tap Inventory. Check quantity reconciliation on a card. Use the
   guided Receive and Count flows.
4. Tap Orders. Open an order, move it forward with the bottom action.
5. From a confirmed order, prepare a fulfillment and work it forward.
6. Open Notifications and check whether alerts identify their orders.
7. Rotate the phone, use the keyboard in forms, scroll long lists and
   return. Report anything that feels wrong, in any order of priority.

## Platform administration sign-in (development fixture)

The platform admin app at port 3403 enforces mandatory MFA. A documented
development fixture administrator exists with every gate satisfied:

- Email: `dev-admin@spareparts-platform.test`
- Password: `E2eDevPassword123!`
- Authenticator secret (base32): `JBSWY3DPEHPK3PXP`

Enter the secret into any authenticator app (it is the base32 encoding of
"Hello!", the same deterministic fixture the automated end-to-end suites
use) and sign in with the current 6-digit code. The fixture is created by
`npm run db:seed:platform-admin --workspace=@spareparts/db`, is idempotent,
refuses to run against non-localhost databases, and must never exist
outside local development.

## Known gaps in this increment

- Notification entries written before this iteration keep their generic
  copy (history is never rewritten).
- Settings sections, product creation, staff, activity and payments
  still use the previous desktop-oriented layout on mobile.
- Storefront and platform administration are not yet migrated.
- VAT inclusive/exclusive pricing entry is a planned separate change,
  not yet implemented.
- Physical-device keyboard behavior remains the open question emulation
  cannot answer.

## Fixture reset

If you prefer a clean database for review, ask for a fixture reset before
starting. The current data includes real orders, sales and stock
movements from verification, so the shop looks lived-in rather than
empty. Resetting is destructive to that history and is only done on
explicit request.
