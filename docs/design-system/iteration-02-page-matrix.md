# Iteration 02 page-to-issue matrix (newshots 1-78)

Evidence: operator iPhone, 26 Dec 17:26-17:52, two networks (192.168.1.3 Wi-Fi,
172.20.10.3 hotspot). Grouped overlapping captures. T = technical failure,
C = cosmetic/composition, D = domain/data defect under investigation.

## Home (pages 1-3)
- p1: merchant identity strip on root screen (C, shell); visible "Dashboard"
  heading + freshness line + full-width Refresh + divider (C); edge-to-edge
  nav, plus overflowing the bar (C, shell); hero ETB 0.00 with 29 open /
  37 total orders (D, INV-D metric definitions)
- p2: recent orders keyed by reference not product (C, hierarchy)
- p3: Revenue trend "No completed sales in this window" occupying full chart
  card height despite completed/collected orders existing (D INV-D + C collapse
  empty chart space); orders trend chart fine

## Orders list/detail (pages 4-8, 78)
- p4: duplicate "Orders" titles, verbose subtitle, freshness line, stacked
  filter form before first result (C)
- p5-6: Completed + Payment Collected orders carry "Not Started" fulfillment
  chip (D INV-B); "1 item" fine but chips ambiguous (Created vs Not Started
  inconsistent vocab) (C/D)
- p7-8: order W0RA48 total ETB 250.00 correct (200 incl VAT + 50 delivery);
  repeated completion text; payment breakdown labels need "Subtotal before
  VAT" treatment per pricing workstream
- p78: order BS8EDF total ETB 200.00 correct (150 + 50). Most orders correct.

## Sell workspace (pages 9-11)
- p9: long unbroken fixture names truncate; layout otherwise sound (C stress)
- p10: keyboard placement good (preserve); projected balance not visible
  while typing (C)
- p11: projected balance visible after keyboard dismissal; confirmation
  microcopy + pinned Review correct

## Inventory (pages 12-17)
- p12-13: product names wrap to two lines, three equal-weight buttons,
  "Never physically counted" repeated per row (C compact rows mandate)
- p14: untracked variants section shows technical failure "Platform API
  unavailable" + machine correlation id, no Try again (T/C INV-C)
- p15: total inventory failure: header degraded to generic "Store",
  freshness "Not available", guard notice + failure card + untracked error
  stacked = multiple simultaneous technical messages (T INV-C); needs one
  contextual recovery per section
- p16-17: while stock failed, untracked variants still offer "Start tracking"
  actions (D INV-C action eligibility inconsistent); untracked list long,
  not collapsed behind count (C)

## More / products / staff / settings (pages 18-29, 47-61, 69-76)
- p18: More lacks identity + appearance; permissions footer present (C)
- p19-20: products list = desktop fallback: kicker, verbose subtitle,
  freshness, full-width Refresh, duplicated section titles, stacked filters,
  Columns menu on mobile (C)
- p23-27: product detail: headings inside nested cards repeated, slug/ID
  primary, verbose explanatory duplication, "Declare fitment"/"Declare part
  number" labels (C)
- p50: duplicate back controls (chevron + "Back to staff"); identity sections
  duplicated (C)
- p59: settings failure dead-end, no Try again (T INV-C) - incident was
  environmental (stale proxy) but missing retry is a real defect
- p69-76: settings long scroll; documents before contact; legal/license
  edit affordances small (C grouping mandate)

## Fulfillment (pages 30-36)
- p30-31: "Carrier Delivery" repeated titles, "1 line" grammar, ambiguous
  Created/Completed badges; SAME ORDER appears twice (J45B9Y, XD7PSP,
  EG785G: one Created + one Completed each) (D INV-B repeated entries)
- p33: completed fulfillment shows "Products to prepare", duplicate "Open
  the order" links; Shipments section failure with machine reference, no
  Try again (C/T)
- p35-36: ORDER M7E8BM TOTAL ETB 276.09 - VAT double counted
  (200 + 26.09 + 50) vs correct 250 elsewhere (D INV-A smoking gun);
  "2 of 2 fulfilled" with "Start preparation" CTA still offered (D INV-B);
  both Created + Completed fulfillments on one order; Cancel order offered
  on fulfilled order (D eligibility); "1 lines" grammar (C)

## Payments (pages 37-44)
- p37: subtitle claims "Payment method details ... never shown" while Method
  appears on rows (copy paradox, C); outcomes summary vertical sprawl (C)
- p38-40: ULID-primary payment rows; order references are ULIDs not human
  refs; rows-size selector + single-page pagination chrome; failure reasons
  "Not available" noise (C)
- p42: payment detail attempts table clipped horizontally (C mandate:
  mobile timeline/cards); ULID-first hierarchy (C)

## Notifications (pages 45-46, 77)
- p45: "No unread notifications" displayed while history FAILED to load
  (D/C honesty); Mark all read visible at zero; no retry in failure (C)
- p46: "interruptions"/"enrollment" jargon; secure-connection reason not
  explained in ordinary language; preferences stuck loading (C/T)
- p77: escalation alert does not identify the order; generic "needs
  attention"; no deep link affordance (C/D mandate)

## Sell/Receive/Count dialogs from inventory cards (pages 62-68)
- p62: Count dialog exposes "Scope of effect", "Required permission:
  act:inventory", COUNT OPERATION ULID, uppercase technical labels (C)
- p64: Receive dialog: same technical exposure; Adjustment dropdown
  (increase/decrease) inside a receive flow (C/D workflow separation)
- p66-67: OLD technical sell dialog still opens from inventory card Sell
  (D unification defect): dense retry-identity explanation, operation ULID,
  movement history inside dialog (C)
