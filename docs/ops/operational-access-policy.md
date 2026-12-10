# Operational access policy

Domain AE constraint: operational access is exceptional authority. It never
bypasses IAM, audit, or governance, and operational tooling must never become
an implicit authority path.

## Access classes

### 1. Application access (ordinary)

All platform and tenant operations flow through the same IAM, permission, and
RLS enforcement as any other actor. There is no separate "operator mode" in
the application. Staff with `act:*` permissions are bound by mandatory MFA
(see AGENTS.md password/MFA lifecycle) and every governed action appends to
the authoritative audit streams.

### 2. Database access (exceptional)

Direct database access is exceptional and bounded:

- **Who**: platform operators holding deployment credentials, individually
  named in the environment's access roster.
- **What**: schema migrations, RLS policy application, provisioning scripts,
  incident diagnosis. Never business-data mutation outside a governed
  procedure.
- **Scope**: the migration/trusted connection role only — never the web
  application role (see policy-deployment rules in AGENTS.md).
- **Time-bounded**: access is exercised per deployment or incident, not
  held open. Local dev uses loopback-only credentials.

### 3. Infrastructure access (exceptional)

Server, container, and secret-store access follows the deployment runbook.
Every access is tied to a named individual, a reason, and a time window.

## Audit requirements

- Application-level operations are recorded in the append-only audit streams
  (auth_events, staff/tenant governance events, platform_audit_events,
  policy deployments, search audit).
- Exceptional access (database, infrastructure) produces operational records
  outside the business audit stream: deployment logs, incident records,
  access reviews. These are reviewable artifacts, not informal activity.
- Quarterly access review: enumerate who holds exceptional access, confirm
  continued need, revoke what is no longer justified.

## No impersonation (hard boundary)

Verified by construction: the codebase contains no impersonation, act-as,
sudo-mode, or on-behalf-of machinery (greppable invariant — any introduction
of these terms in non-spec code is a review blocker). Specifically forbidden:

- Impersonating tenants or customers through any operational tooling.
- "Support access" that bypasses IAM, RLS, or permission enforcement.
- Production-only shortcuts, hidden endpoints, or debug backdoors.
- Reading customer data beyond what the audit-explorer redaction boundaries
  permit (no raw payloads, IPs, user agents, customer identifiers).

Support workflows use the bounded staff-assist actions (session revoke,
password reset, MFA reset) which are themselves permission-gated and audited.
There is no way for an operator to act *as* a customer or tenant; operators
can only act *on* accounts through governed, audited transitions.

## Break-glass procedure

Break-glass means: a situation where normal access paths are unavailable
(e.g. all platform admins locked out) and exceptional credential use is
required to restore governance. Rules:

1. Break-glass credentials (database owner, infrastructure root) are stored
   offline, sealed, and their use requires two named individuals where the
   environment supports it.
2. Every break-glass use is documented within 24 hours: who, when, why,
   what was done, what authority was restored.
3. Break-glass access never bypasses domain invariants — it restores the
   ability of legitimate actors to use governed paths. It is never used to
   mutate business state directly except to repair access-governance records
   (accounts, roles, MFA state), and even then through documented SQL or
   provisioning scripts, never ad-hoc edits.
4. After any break-glass event, rotate the exercised credentials and review
   why the normal path failed.
