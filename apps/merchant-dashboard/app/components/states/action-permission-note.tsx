/**
 * Inline permission-denied explanation for mutation action surfaces.
 *
 * @remarks
 * - **Scope:** merchant-dashboard presentation.
 * - **Authority:** callers render this only when the authenticated user lacks
 *   the relevant action permission.
 * - **Invariants:** permission denial is never silent. Disabled controls
 *   alone do not explain themselves; this note states the restriction and the
 *   honest escalation path beside the affected actions.
 */

interface ActionPermissionNoteProps {
  area: string;
}

/**
 * Renders the permission-denied explanation for one action area.
 *
 * @param props - Component props.
 * @param props.area - Human-readable action area, for example "order actions".
 * @returns The permission note paragraph.
 */
export function ActionPermissionNote({ area }: ActionPermissionNoteProps) {
  return (
    <p
      role="note"
      className="rounded-xl border border-dashed border-border px-3 py-2 text-xs text-muted-foreground"
    >
      Your role cannot perform {area}. Contact your store administrator if you need access.
    </p>
  );
}
