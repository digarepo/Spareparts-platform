# Staff identity, roles and account security

Scope: platform staff (`scopeCode = 'platform'`). Tenant/customer identity is a
separate concern and is intentionally out of scope here.

## 1. How staff registration works today

- A platform admin invites staff from `/staff` (`inviteStaff` in
  `apps/api/src/modules/staff-admin`).
- The API creates an `Identity` (email), a platform `Account`, role
  assignments, a `staff_invitation_tokens` row, and a
  `StaffGovernanceEvent`. **No credential exists yet.**
- The invitation email is sent through `MailService` (provider-selected via
  `MAIL_PROVIDER`; `resend` delivers, anything else logs for local dev). The
  acceptance link is built from `PLATFORM_ADMIN_URL`. Every send lands in
  `notification_events`, the append-only delivery ledger; a mail failure
  never rolls back the committed invite.
- The raw token is returned once for manual relay as a fallback; the admin
  dialog states plainly whether the email was queued.
- The invitee opens `/invite/accept?token=...`, sets their own password
  (`POST /auth/invite/accept`), and signs in normally. Successful link
  redemption is the email-verification proof — the link could only reach
  the right mailbox.

**Remaining gap:** email change remains a governed action, not self-service.

## 2. Do we need Google sign-in (SSO)?

No — not required now. Industry practice for internal/admin consoles:

- **Credential sign-in + enforced MFA** is the baseline (Shopify, Stripe,
  Whatnot, Marketplacer all do this for staff/team accounts).
- **SSO (OIDC/SAML, e.g. Google Workspace)** is an _enterprise upgrade path_ —
  valuable once staff count grows or an org identity provider exists. It is
  additive later; the `Identity`/`Account` model already separates identity
  from credentials, so an `oidc_identities` link table can be added without
  restructuring.

Decision: credential sign-in now, **forced password change on first login**
(makes the out-of-band temp password single-use in practice), MFA for
privileged roles next, SSO deferred.

## 3. Staff profile

Industry-standard staff profile fields (Shopify staff, Marketplacer operator,
AmeriCommerce groups, Whatnot team):

| Field        | Required   | Notes                                                                     |
| ------------ | ---------- | ------------------------------------------------------------------------- |
| `firstName`  | yes        | Ethiopian naming fits: given name                                         |
| `middleName` | no         | father's name convention                                                  |
| `lastName`   | yes        | grandfather's/family name                                                 |
| `phone`      | no         | canonical **E.164** via `EthiopianPhoneSchema`                            |
| `jobTitle`   | no         | display only                                                              |
| `avatarUrl`  | no         | deferred; initials avatar used in shell                                   |
| `email`      | (identity) | login identifier; changes are a governed action, not profile self-service |
| `roles`      | (account)  | assigned via staff governance, never self-service                         |

Storage: `staff_profiles` keyed to `account_id` (platform accounts only).
Editable by the owner (`PATCH /admin/profile` or auth-boundary `/me` routes)
and readable by `view:staff` admins for attribution.

## 4. User-facing surfaces

- **User menu** (shell header): display name + email, links to profile and
  security settings, **Sign out** (calls `POST /auth/logout`, revokes the
  refresh-token session, clears local session).
- **`/profile`**: view/edit names + phone; shows roles (read-only), account
  status, last login.
- **`/settings/security`** (or section of profile): change password, MFA
  enrollment/status, active sessions list + revoke.
- **System settings**: _not_ a user surface — platform configuration belongs
  under governance (policies catalog is the precedent). Any `/settings`
  route stays personal-settings only.

## 5. Password policy

Baseline aligned with NIST 800-63B and common enterprise admin practice:

- **Length**: minimum 12 characters (passphrase-friendly); no composition
  rules beyond length (NIST dropped complexity mandates).
- **History**: cannot reuse the **last 10** passwords — `password_history`
  stores hashes per identity; verify on change.
- **Expiry**: configurable `PASSWORD_MAX_AGE_DAYS`, default **365** for
  platform staff. Note: NIST recommends rotation _only_ on compromise
  evidence; we keep a long cycle because the user asked for periodic change.
  Response: `password_expires_at` on the credential; sign-in blocks when
  expired and routes to forced change.
- **Forced change**: `password_must_change` flag set on invitation and on
  admin reset; cleared only by a successful self-service change.
- **Lockout/rate limit**: existing rate-limit boundary applies; no new work.

## 6. MFA

- **TOTP (authenticator app)** is the industry default for staff consoles —
  hardware-key/WebAuthn is the stronger upgrade path, deferred.
- Enrollment (implemented): `POST /admin/profile/mfa/start` returns the base32
  secret + otpauth URI once; `POST /admin/profile/mfa/confirm` verifies one
  TOTP code, activates the enrollment, and returns **8 one-time recovery
  codes** once (server stores hashes only); `POST /admin/profile/mfa/disable`
  requires a current authenticator or recovery code. TOTP is RFC 6238 via a
  local HMAC-SHA1 implementation (`infrastructure/totp.ts`), no dependency.
- Sign-in (implemented): password-first; when the identity has an enabled
  enrollment, `/auth/login` returns an `mfaRequired` challenge with a
  5-minute signed ticket (`type: mfa_challenge`) instead of tokens.
  `POST /auth/mfa/verify` accepts a TOTP code or an unused recovery code,
  then mints the real session. `mfa_challenge`, `mfa_verify`, `mfa_failure`,
  `mfa_enroll`, and `mfa_disable` are recorded as auth events.
- Storage (implemented): `mfa_enrollments` (one row per identity, status
  pending/enabled/disabled) and `mfa_recovery_codes` (hash-only, consumed
  via `used_at`, never returned after issuance). Applied in both databases;
  the application role holds DML on both tables (`rls/072`).
- Admin reset (implemented): `POST /admin/staff/:id/mfa/reset` under
  `act:staff` requires typed email confirmation plus a reason, disables the
  enrollment, destroys recovery codes, revokes all sessions, and records a
  `reset_staff_mfa` governance event.
- Role enforcement: MFA remains opt-in until enrollment adoption is
  confirmed; mandatory enforcement for privileged roles is the next step.

## 7. Role taxonomy

Researched model: AWS job-function managed policies, Marketplacer operator
roles, AmeriCommerce groups, Whatnot/Shopify team permissions. Common shape:
one full-admin, one or two least-privilege read roles, functional action roles.

| Role                      | Purpose                                                                                                        | Permissions                                                                                                                                         |
| ------------------------- | -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `platform_admin`          | Full platform control (existing)                                                                               | all `view:*` + all `act:*`                                                                                                                          |
| `platform_auditor`        | Compliance review (existing)                                                                                   | `view:dashboard,audit,payments,payment-events,payment-event-detail,policies,system-health` + `act:audit` (export)                                   |
| `platform_support`        | Tenant/user support: inspect state, answer questions, unblock stuck flows. Read-only + bounded assist actions. | `view:dashboard,tenants,staff,payments,payment-events,system-health` + `act:support-tools` (assist only: session revoke, password reset, MFA reset) |
| `platform_operations`     | Day-to-day ops: tenant lifecycle, catalog/search governance                                                    | `view:dashboard,tenants,staff,policies,search-governance,system-health` + `act:tenants,act:search-governance`                                       |
| `platform_security_admin` | Access governance only: staff lifecycle, roles, audit export                                                   | `view:dashboard,staff,roles,audit` + `act:staff,act:audit`                                                                                          |

Principles (fail closed, already enforced by the permission system):

- Permissions are assigned to roles; roles are assigned to accounts. Nothing
  is inferred from names — the durable check is the permission set.
- Support deliberately gets **no** `view:payment-event-detail`, no
  `view:audit` — read-only diagnostic access, no PII envelope, no export.
- "Help resolve stuck issues" runs through `act:support-tools`, accepted
  alongside `act:staff` on exactly three bounded endpoints
  (`/admin/staff/:id/sessions/revoke`, `/password/reset`, `/mfa/reset`).
  Each writes its normal audited governance event. Invite, role changes,
  and suspend/reactivate remain `act:staff` only.
- New roles are seeded; assignments stay per-account and audited.

## 8. Implementation order (easiest → complex)

1. **Role taxonomy seed** — new Permission/Role/RolePermission rows + doc. _(done: `packages/db/ops/platform-staff-roles.sql`)_
2. **Sign-out / user menu** — shell header menu calling `/auth/logout`. _(done: `admin-user-menu.tsx`; revokes the refresh-token session server-side, then clears the local session)_
3. **Staff profile** — `staff_profiles` table + RLS, self-service profile
   page, display name in shell + staff directory. _(done: `/admin/profile` self-service API gated by `view:profile`/`act:profile`, `/profile` and `/settings` routes; `displayName` flows into the staff directory and detail surfaces.)_
4. **Password policy** — history table, expiry, must-change flag + forced
   change flow. _(done: `password_histories` (hash-only, append-only, last 12 compared), `PasswordCredential.must_change`/`last_changed_at`, `POST /auth/password/change` revoking all sessions, invited/reset credentials flagged `mustChange` with a forced-change guard in the shell, staff-admin `POST /admin/staff/:id/password/reset` under `act:staff`. Calendar expiry is intentionally not implemented per NIST 800-63B.)_
5. **System settings surface** — personal settings route + admin settings
   entry (read-only catalog of platform-level configuration). _(done: `/settings` carries account details, the change-password form, the MFA lifecycle card, and session status)_
6. **MFA TOTP** — enrollment, challenge sign-in, recovery codes, admin reset. _(done: see §6; `mfa_enrollments` + `mfa_recovery_codes`, `/auth/mfa/verify`, `/admin/profile/mfa/_`, `/admin/staff/:id/mfa/reset`, sign-in challenge step, settings enrollment UI, staff-detail reset dialog)\*

Delivered extensions since the base rollout:

- **Audited support assistance** — `act:support-tools` granted to `platform_support` and `platform_admin`, accepted beside `act:staff` on the three bounded staff-assist endpoints (session revoke, password reset, MFA reset); invite/role/status remain `act:staff` only.
- **Mandatory MFA for action-capable accounts** — `/auth/validate` returns `mustEnrollMfa` when the account holds any `act:*` permission without an enabled enrollment; the guarded shell blocks all routes behind the enrollment screen until `Done` re-validates. Read-only accounts are exempt.
- **Catalog reference governance** — `view:catalog-reference` and
  `act:catalog-reference` govern the shared hierarchical product category
  structure (Domain I). Grants follow the vehicle reference pattern:
  `platform_operations` maintains structure, `platform_admin` retains full
  control, `platform_auditor` reads for compliance review. Tenant actors can
  never create or mutate shared categories; tenant-defined internal
  classifications remain tenant-scoped at the RLS boundary.
- **Invitation-link onboarding** — invites no longer issue temporary passwords. `inviteStaff` creates a `staff_invitation_tokens` row (SHA-256 hash of a 256-bit bearer token, 7-day expiry, single use) and returns the raw token once; the administrator relays the acceptance link (`/invite/accept?token=...`). `POST /auth/invite/accept` is a bounded pre-auth endpoint that resolves the hash, creates the invitee's chosen credential (`mustChange=false`), consumes the token, and records an `invite_accept` auth event. Expired, used, or unknown tokens fail closed. Acceptance links are delivered via `MailService` (`apps/api/src/mail`): a provider-agnostic `send()` boundary recording every attempt in `notification_events`; `MAIL_PROVIDER=resend` selects the Resend HTTP provider, any other value falls back to a log provider so local dev needs no secrets. SES plugs in later as another `MailProvider` implementation.

## 7a. Administrative recovery actor-target authorization matrix

The three staff-assist endpoints (`/admin/staff/:id/sessions/revoke`,
`/password/reset`, `/mfa/reset`) are credential- and access-affecting
recovery operations. Authorization is two-dimensional: the actor needs the
base capability (`act:staff` or `act:support-tools`, enforced durably), and
the specific actor-target combination must be permitted by this matrix.
Evaluation uses effective permissions across every assigned role on both
sides — never role names, never token claims — so multi-role accounts are
classified by their highest effective privilege. Every combination not
explicitly allowed is denied.

Actor classes:

- **Governor** — effective permissions include `act:staff`
  (`platform_admin`, `platform_security_admin`).
- **Support** — effective permissions include `act:support-tools` but not
  `act:staff` (`platform_support` in the canonical taxonomy).

| Target                                                           | Governor | Support |
| ---------------------------------------------------------------- | -------- | ------- |
| Holds `act:staff` through any role combination                   | allow\*  | deny    |
| Holds `act:support-tools` (without `act:staff`) — a peer         | allow\*  | deny    |
| Ordinary staff (neither capability, any view/act mix below them) | allow\*  | allow   |
| Self                                                             | deny     | deny    |
| Last active platform administrator                               | deny     | deny    |

\* subject to the self and last-admin rows.

Rationale and boundaries:

- **Why ordinary staff are the legitimate support population.** Any
  credential or MFA reset of an account yields that account's full privilege
  set to whoever controls the recovery. Permitting support to reset
  governance-capable accounts (administrators, security administrators, or
  fellow support holders) is a privilege-escalation path: the resetter
  obtains access-governance power they were never granted. Ordinary staff —
  `platform_operations`, `platform_auditor`, and deployment-specific
  read-only roles — hold no access-governance capability, so assisting them
  cannot escalate the actor into staff governance. The residual privilege
  difference (for example `act:audit` or `act:tenants` on the target) is
  accepted as the documented purpose of the help desk and is mitigated by
  step-up authentication, mandatory reasons, durable audit, and mandatory
  MFA re-enrollment after reset.
- **Self-targeting is denied for every actor**, including governors.
  Self-service password change and MFA management live in the dedicated
  authenticated account flows (`/auth/password/change`,
  `/admin/profile/mfa/*`), which impose their own proof-of-possession
  requirements; the administrative tools must not bypass them.
- **The last active platform administrator can never be targeted** by any
  actor through the assist endpoints, suspension, or removal of the
  `platform_admin` role. Losing that account means total platform lockout.
  Recovery of that account is the documented break-glass procedure, not an
  administrative action. The protection is absolute — it does not depend on
  the actor's intent or seniority.
- **Step-up authentication**: password reset and MFA reset require the
  actor's own current password (`stepUpPassword`), verified server-side at
  request time. Reauthentication happens at the moment of the operation,
  which satisfies recency by construction rather than trusting login age.
  Session revocation is non-credential and self-recoverable by re-login, so
  it requires the base capability and a reason but no step-up. The MFA
  reset additionally keeps its typed email confirmation. Step-up secrets
  are never persisted, logged, or written to audit records.
- **Denial records**: every matrix or step-up rejection writes a
  `<action>_denied` row to `staff_governance_events` (target, actor, cause,
  operator reason, correlation id) before the request fails. Records never
  contain passwords, tokens, or hashes.
- **No mutation on rejection**: authorization runs before the mutation
  transaction begins, so a rejected request creates no credential, MFA,
  session, or account-state change of any kind — only the denial record.

## 7b. Administrator role governance and transactional consistency

Role assignment is governed by explicit anti-escalation rules, enforced
server-side in the locked mutation transaction for direct grants and before
the creation transaction for invitations (an alternate assignment path):

- **`platform_admin` may only be granted by a platform administrator.**
  Membership is evaluated on durable role assignments, not permission
  coverage: even a multi-role actor whose combined permissions cover the
  administrator set cannot create a new administrator.
- **Assignments are subset-controlled.** An actor may never grant a role
  conferring permissions they do not themselves hold. Because the union of
  subsets cannot exceed the actor's own envelope, indirect escalation
  through multi-role combinations is impossible by construction. Practical
  consequence: security administrators can provision peer security
  administrators but cannot provision support, operations, or auditor staff
  whose roles carry permissions outside the security envelope; provisioning
  those roles is the platform administrator's job.
- **Self-modification of privileged role assignments is denied in both
  directions** for any role granting `act:staff` or `act:support-tools`.
  Administrative endpoints are never a self-promotion or self-demotion path
  for governance capability.
- **Administrator credential recovery requires administrator membership.**
  Resetting the password or MFA of a `platform_admin` member is denied for
  every actor who is not themselves a `platform_admin` member — holding
  `act:staff` as a security administrator is not sufficient, because a
  credential or MFA reset yields the target's complete privilege set to
  whoever controls the recovery. Session revocation of administrators
  remains available to security administrators because it cannot yield
  credential control.
- **Denials are security records.** Every rejected grant or invitation
  writes `assign_staff_role_denied` (or the matching action) with the cause
  and correlation id and no secret material.

Transactional consistency: every staff governance mutation (role, status,
session revocation, credential and MFA reset) acquires one
transaction-scoped PostgreSQL advisory lock before reading any state, and
the authorization matrix, role-governance rules, and last-administrator
invariant are evaluated inside that locked transaction. Concurrent
operations therefore serialize: two simultaneous attempts to strip the last
two administrators cannot both succeed. These are rare low-volume
operations, so a single lock key is the correct simplicity-throughput
trade-off. Denied operations commit no mutation; the denial record is
written afterwards through a separate transaction so it survives
independently.

## 7c. Step-up verification, abuse bounds, and session revocation immediacy

Sensitive credential recovery (password reset, MFA reset) requires **both**
factors of the actor's own authentication, verified fresh at request time:

- `stepUpPassword`: the actor's current password, verified against the
  stored argon2id hash. Never persisted, logged, or written to audit.
- `stepUpMfaCode`: a fresh six-digit TOTP code from the actor's enabled
  enrollment. Actors without an enabled enrollment fail closed; MFA
  re-enrollment is always available through self-service, so no lockout
  condition is created. The failure response is uniform across password
  and code failure so it cannot oracle which factor failed.

Both verification attempts are bounded by explicit operational abuse lanes
(`staff_password_reset`/`staff_mfa_reset` at 5/minute,
`staff_session_revoke` at 10/minute, overridable per deployment through
`RATE_LIMIT_STAFF_*_PER_MINUTE`). Lanes are consumed per client address
AND per acting account, so neither dimension alone permits sweeping.
Argon2 verification cost is treated as a brute-force barrier, never as a
request-rate control.

**Immediate session revocation.** Access tokens carry the issuing
session's token family. The authentication guard validates that family
through `app.validate_session_token_family` on every platform- and
tenant-scope request: a session revoked for any security reason (logout,
password change/reset, MFA reset, administrative revocation) terminates
its access tokens immediately instead of at JWT expiry. Rotation
revocations are not security revocations; the chain continues through its
successor, so rotation-retired access tokens remain valid for their own
short lifetime exactly as before. Customer scope is excluded by design:
it carries no administrative capability, is the high-volume surface, and
its residual exposure remains bounded by the 15-minute token lifetime.
Tokens minted before this enforcement carry no family claim and remain
valid until their own expiry — a bounded migration window of at most one
access-token lifetime after deployment. The validation cost is one
indexed security-definer lookup per staff-scope request, measured at
roughly 1.6 ms locally; no cache is used because immediacy is the point.

## Deferred work (recorded, not scheduled)

- **Trusted-device MFA deferral** — skip the TOTP challenge on a previously
  verified device for a bounded window (typically 30 days). Design notes for
  when we build it: a signed device cookie issued after a successful MFA
  verify, bound to the identity, with `trusted_devices` persistence (hashed
  device secret, last-seen, expiry) plus a settings surface to list/revoke
  devices and an audit event per trust/revoke. Must degrade safely — lost or
  mismatched cookie just falls back to the normal challenge. It is a real
  feature with its own threat model (device theft, cookie exfiltration), not
  a flag on the existing flow.

Each step: contracts → service → UI → tests → verify → commit.
