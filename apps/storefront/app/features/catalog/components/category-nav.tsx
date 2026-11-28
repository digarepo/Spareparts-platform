import { Link } from 'react-router';

import type { TaxonomyView } from '../../../lib/contracts';
import { ROUTES } from '../../../shell/nav';

/**
 * Category navigation (STOREUI12-032).
 *
 * @remarks
 * - **Scope:** catalog discovery surfaces.
 * - **Invariants:** categories are the guaranteed fallback when search is
 *   degraded — this nav must never depend on search infrastructure.
 *   Only root-level taxonomies render as primary nav; children are shown
 *   via breadcrumbs on category pages.
 */
export function CategoryNav({
  taxonomies,
  activeId,
}: {
  taxonomies: TaxonomyView[];
  activeId?: string;
}) {
  if (taxonomies.length === 0) return null;
  return (
    <nav aria-label="Categories" className="flex flex-wrap gap-2">
      {taxonomies.map((t) => (
        <Link
          key={t.id}
          to={ROUTES.category(t.id)}
          aria-current={t.id === activeId ? 'page' : undefined}
          className={`inline-flex h-8 items-center rounded-full border px-3 text-sm ${
            t.id === activeId
              ? 'border-primary bg-accent text-foreground'
              : 'border-border bg-card text-foreground hover:bg-accent'
          }`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
