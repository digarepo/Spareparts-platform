# Payments observability privacy regression checklist (ADMINUI10-122)

Run this checklist whenever payments observability contracts, queries, or UI
surfaces change. Every item is also covered by automated tests.

| #   | Check                                                                                                                                                                  | Automated coverage                                                                                                                            |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | No PAN-like fields (card numbers, `pan`, `rawPayload`) in any list or drilldown response                                                                               | `payments-admin.e2e.spec.ts` ("lists and drills into events without leaking raw provider or customer data"), `payments-admin.service.spec.ts` |
| 2   | No raw payment method details (provider intent/payment/session IDs); references are truncated SHA-256 digests                                                          | `payments-admin.service.spec.ts` (digest assertions `^[a-f0-9]{16}$`)                                                                         |
| 3   | No customer identifiers or contact data (`customerId`, `tenantId`, email, address, `idempotencyKey`, fingerprint) unless an explicitly admin-safe envelope provides it | `payments-admin.service.spec.ts` forbidden-string assertions, `payments.spec.tsx` ("never renders sensitive payment fields")                  |
| 4   | Event list (Tier B) requires `view:payment-events`, fetched only when granted                                                                                          | `payments-admin.e2e.spec.ts` tier test, `payments.spec.tsx` ("does not request event data without the event-list permission")                 |
| 5   | Event drilldown (Tier C) requires `view:payment-event-detail`, gated separately from Tier B                                                                            | `payments-admin.e2e.spec.ts`, `payments.spec.tsx` ("shows the drilldown restriction for list-only actors")                                    |
| 6   | Redaction is the default: responses are contract-parsed envelopes, not raw rows                                                                                        | `AdminPaymentEvents*` schemas in `packages/contracts/src/admin/payments.ts`, spec fixtures                                                    |
| 7   | No mutations on the observability route; the `payments-admin` controller exposes GET only                                                                              | `payments-admin.controller.ts` (no POST/PUT/DELETE), route contains no action dialogs                                                         |
| 8   | Aggregate metrics (Tier A) contain counts and currency totals only, never row identifiers                                                                              | `payments-admin.e2e.spec.ts` ("returns bounded aggregates with no identifiers")                                                               |

## Result

All items pass as of commit `fc0f43a` (initial observability) and remain
verified by the listed suites. Unauthorized roles receive 403 for Tier B/C
surfaces both at the API boundary and in the UI.
