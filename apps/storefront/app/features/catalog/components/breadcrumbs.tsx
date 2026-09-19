import { Link } from 'react-router';

import type { TaxonomyView } from '../../../lib/contracts';
import { ROUTES } from '../../../shell/nav';

/**
 * Breadcrumbs (STOREUI12-032).
 *
 * @remarks
 * - **Scope:** catalog navigation context.
 * - **Invariants:** hierarchy is derived from the taxonomy parent chain —
 *   the trail always terminates at Home and never fabricates ancestors.
 */
export function Breadcrumbs({
  trail,
  current,
}: {
  /** Ordered ancestors, root first. */
  trail: TaxonomyView[];
  current: string;
}) {
  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <li>
          <Link to={ROUTES.home} className="hover:text-foreground">
            Home
          </Link>
        </li>
        {trail.map((t) => (
          <li key={t.id} className="flex items-center gap-1.5">
            <span aria-hidden>/</span>
            <Link to={ROUTES.category(t.id)} className="hover:text-foreground">
              {t.label}
            </Link>
          </li>
        ))}
        <li className="flex items-center gap-1.5 text-foreground">
          <span aria-hidden>/</span>
          <span aria-current="page">{current}</span>
        </li>
      </ol>
    </nav>
  );
}

/** Builds the ancestor trail for a taxonomy (root first, self excluded). */
export function buildTaxonomyTrail(
  taxonomies: TaxonomyView[],
  taxonomyId: string,
): TaxonomyView[] {
  const byId = new Map(taxonomies.map((t) => [t.id, t]));
  const trail: TaxonomyView[] = [];
  let cursor = byId.get(taxonomyId)?.parentId ?? null;
  const seen = new Set<string>();
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const node = byId.get(cursor);
    if (!node) break;
    trail.unshift(node);
    cursor = node.parentId ?? null;
  }
  return trail;
}
