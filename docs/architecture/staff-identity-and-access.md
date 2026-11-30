# Staff identity, roles and account security

Scope: platform staff (`scopeCode = 'platform'`). Tenant/customer identity is a
separate concern and is intentionally out of scope here.

## 1. How staff registration works today

- A platform admin invites staff from `/staff` (`inviteStaff` in
  `apps/api/src/modules/staff-admin`).
- The API creates an `Identity` (email), a `PasswordCredential` (argon2id),
  a platform `Account`, role assignments, and a `StaffGovernanceEvent`.
- The generated **temporary password is returned once** in the response; the
  inviting admin conveys it out of band.
- The invitee signs in with email + temporary password.

**Gaps vs. practice:** no forced password change on first login, no expiry on
the temporary password, no profile fields, no MFA.

## 2. Do we need Google sign-in (SSO)?

No — not required now. Industry practice for internal/admin consoles:

- **Credential sign-in + enforced MFA** is the baseline (Shopify, Stripe,
  Whatnot, Marketplacer all do this for staff/team accounts).
- **SSO (OIDC/SAML, e.g. Google Workspace)** is an *enterprise upgrade path* —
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

| Field | Required | Notes |
|---|---|---|
| `firstName` | yes | Ethiopian naming fits: given name |
| `middleName` | no | father's name convention |
| `lastName` | yes | grandfather's/family name |
| `phone` | no | canonical **E.164** via `EthiopianPhoneSchema` |
| `jobTitle` | no | display only |
| `avatarUrl` | no | deferred; initials avatar used in shell |
| `email` | (identity) | login identifier; changes are a governed action, not profile self-service |
| `roles` | (account) | assigned via staff governance, never self-service |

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
- **System settings**: *not* a user surface — platform configuration belongs
  under governance (policies catalog is the precedent). Any `/settings`
  route stays personal-settings only.

## 5. Password policy

Baseline aligned with NIST 800-63B and common enterprise admin practice:

- **Length**: minimum 12 characters (passphrase-friendly); no composition
  rules beyond length (NIST dropped complexity mandates).
- **History**: cannot reuse the **last 10** passwords — `password_history`
  stores hashes per identity; verify on change.
- **Expiry**: configurable `PASSWORD_MAX_AGE_DAYS`, default **365** for
  platform staff. Note: NIST recommends rotation *only* on compromise
  evidence; we keep a long cycle because the user asked for periodic change.
  Response: `password_expires_at` on the credential; sign-in blocks when
  expired and routes to forced change.
- **Forced change**: `password_must_change` flag set on invitation and on
  admin reset; cleared only by a successful self-service change.
- **Lockout/rate limit**: existing rate-limit boundary applies; no new work.

## 6. MFA

- **TOTP (authenticator app)** is the industry default for staff consoles —
  hardware-key/WebAuthn is the stronger upgrade path, deferred.
- Enrollment: `POST /auth/mfa/enroll` returns a secret + otpauth URI (shown as
  QR code); `POST /auth/mfa/confirm` verifies one code and activates, issuing
  **8 one-time recovery codes** (stored hashed).
- Sign-in: password-first, then TOTP challenge issues a short-lived mfa token;
  full session minted only after second factor.
- **Required for privileged roles** (`platform_admin`, operations roles);
  optional for support/auditor initially, flagged in UI.
- Admin reset: `act:staff` "Reset MFA" (already listed as a staff feature)
  clears enrollment and forces re-enrollment at next sign-in; audited.

## 7. Role taxonomy

Researched model: AWS job-function managed policies, Marketplacer operator
roles, AmeriCommerce groups, Whatnot/Shopify team permissions. Common shape:
one full-admin, one or two least-privilege read roles, functional action roles.

| Role | Purpose | Permissions |
|---|---|---|
| `platform_admin` | Full platform control (existing) | all `view:*` + all `act:*` |
| `platform_auditor` | Compliance review (existing) | `view:dashboard,audit,payments,payment-events,payment-event-detail,policies,system-health` + `act:audit` (export) |
| `platform_support` | Tenant/user support: inspect state, answer questions, unblock stuck flows. Read-only + bounded assist actions. | `view:dashboard,tenants,staff,payments,payment-events,system-health` (no audit, no event detail, no act) |
| `platform_operations` | Day-to-day ops: tenant lifecycle, catalog/search governance | `view:dashboard,tenants,staff,policies,search-governance,system-health` + `act:tenants,act:search-governance` |
| `platform_security_admin` | Access governance only: staff lifecycle, roles, audit export | `view:dashboard,staff,roles,audit` + `act:staff,act:audit` |

Principles (fail closed, already enforced by the permission system):

- Permissions are assigned to roles; roles are assigned to accounts. Nothing
  is inferred from names — the durable check is the permission set.
- Support deliberately gets **no** `view:payment-event-detail`, no
  `view:audit`, no `act:*` — read-only diagnostic access, no PII envelope,
  no export.
- "Help resolve stuck issues" for support is observability + escalation
  today; a dedicated bounded-assist permission (e.g. `act:support-tools`)
  is the extension point when a real assist action exists — do not widen
  support to tenant governance mutations.
- New roles are seeded; assignments stay per-account and audited.

## 8. Implementation order (easiest → complex)

1. **Role taxonomy seed** — new Permission/Role/RolePermission rows + doc. *(done: `packages/db/ops/platform-staff-roles.sql`)*
2. **Sign-out / user menu** — shell header menu calling `/auth/logout`. *(done: `admin-user-menu.tsx`; revokes the refresh-token session server-side, then clears the local session)*
3. **Staff profile** — `staff_profiles` table + RLS, self-service profile
   page, display name in shell + staff directory. *(done: `/admin/profile` self-service API gated by `view:profile`/`act:profile`, `/profile` and `/settings` routes. Staff-directory display-name integration remains.)*
4. **Password policy** — history table, expiry, must-change flag + forced
   change flow.
5. **System settings surface** — personal settings route + admin settings
   entry (read-only catalog of platform-level configuration). *(personal `/settings` route landed with truthful security-status placeholders)*
6. **MFA TOTP** — enrollment, challenge sign-in, recovery codes, admin reset.

Each step: contracts → service → UI → tests → verify → commit.
