import { Link } from 'react-router';
import { ChevronRight } from 'lucide-react';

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
      <ol className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
        <li>
          <Link
            to={ROUTES.home}
            className="rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            Home
          </Link>
        </li>
        {trail.map((t) => (
          <li key={t.id} className="flex items-center gap-1.5">
            <ChevronRight className="size-3.5" aria-hidden />
            <Link
              to={ROUTES.category(t.id)}
              className="rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              {t.label}
            </Link>
          </li>
        ))}
        <li className="flex items-center gap-1.5 text-foreground">
          <ChevronRight className="size-3.5" aria-hidden />
          <span aria-current="page" className="max-w-52 truncate sm:max-w-none">
            {current}
          </span>
        </li>
      </ol>
    </nav>
  );
}

/** Builds the ancestor trail for a taxonomy (root first, self excluded). */
export function buildTaxonomyTrail(taxonomies: TaxonomyView[], taxonomyId: string): TaxonomyView[] {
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
