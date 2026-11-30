# Spareparts platform conventions

- Use shadcn/ui as the default source for all UI components, through `@spareparts/ui`. Customize shared shadcn wrappers instead of replacing them with stock HTML controls.
- Focus rings and borders must each be at most 1px while remaining visible to keyboard users.
- Do not use em/en dashes in app copy. Use sentences or "to" for ranges.
- Recent activity uses `ActivityTimestamp`: Just now, A minute ago, minutes/hours ago, Yesterday, then the full timezone-aware timestamp. Preserve exact times in the tooltip. Last login is not online presence.

- Admin app project: `@spareparts/admin-panel` (`apps/platform-admin`); API: `@spareparts/api`.
- Verify with `npx nx run-many -t typecheck,build -p @spareparts/admin-panel @spareparts/api @spareparts/contracts @spareparts/ui` and `npx nx run @spareparts/admin-panel:test`.
- Filter API tests through `npx nx run @spareparts/api:test -- --run <paths relative to apps/api>`; Nx loads the root test environment.
- Public/auth routes belong outside `admin-guarded-layout.tsx`; only guarded admin routes receive the app shell.
- Placeholders use shared `lib/form-styles.ts`: regular-weight muted hints, at least 12px, distinct from medium-weight values. Keep input font sizes unchanged for mobile keyboard behavior. Use `FieldDescription` for helper text outside controls, linked by `aria-describedby`; keep textarea placeholders brief.
- `/policies` is the platform operational-rule catalog, not roles/RLS or legal-document publishing. Read effective values from the same `apps/api/src/policy/operational-policies.ts` definitions used by enforcement. Do not add pretend policy editing, invented versions or change timestamps; governed writes/history require a real authority and audit boundary.
- Follow-up scope: editable staff personal profiles (first, middle and last names, canonical E.164 phone, permissions and audit handling). Current staff tasks cover account/access governance, not full personal-profile CRUD.
- Forms use Zod v4 with `noValidate`, `aria-invalid`, error IDs linked through `aria-describedby`, and focus on the first invalid field. Preserve password input exactly. Keep pending actions disabled with visible progress.
- Shared display utilities live in `packages/ui/src/lib/format.ts`, re-exported by the admin and storefront `app/lib/format.ts` adapters: timestamps use the browser timezone with `Africa/Addis_Ababa` as the server/fallback zone. Keep UTC ISO timestamps for storage and `<time dateTime>`. Use `formatDate` for calendar dates and `formatDateTime` for timestamps; date-only strings must not shift calendar days across zones.
- Money display uses ISO codes plus a space (`ETB 1,234,567.00`); pass decimal strings to avoid precision loss. Formatting is not financial arithmetic.
- Ethiopian mobile input normalization/validation lives in `@spareparts/contracts/checkout`: `EthiopianPhoneSchema` accepts national/local/international forms and returns E.164. The order service validates and canonicalizes both addresses before persistence. Do not rewrite historical order snapshots without explicit approval.
- Semantic badges use shared `Badge` variants and admin `lib/status.ts`: success (green), destructive (red), warning (orange), neutral (muted). Always retain a text label; color alone is insufficient.
- User-facing descriptions explain the task or consequences, not implementation boundaries. Keep API/audit references where useful for support and accountability.
- `AdminPageHeader` already lays out action buttons responsively. Pass buttons directly rather than nesting a flex wrapper (the descendant full-width rule otherwise causes mobile overflow).
