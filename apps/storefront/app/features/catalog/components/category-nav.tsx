import { Link } from 'react-router';
import { Button } from '@spareparts/ui/components/ui/button';

import type { TaxonomyView } from '../../../lib/contracts';
import { ROUTES } from '../../../shell/nav';

/** Category fallback navigation independent of search infrastructure. */
export function CategoryNav({
  taxonomies,
  activeId,
}: {
  taxonomies: TaxonomyView[];
  activeId?: string;
}) {
  if (taxonomies.length === 0) return null;
  return (
    <nav
      aria-label="Categories"
      className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0"
    >
      {taxonomies.map((taxonomy) => {
        const active = taxonomy.id === activeId;
        return (
          <Button
            key={taxonomy.id}
            asChild
            variant={active ? 'secondary' : 'outline'}
            className="min-h-9 shrink-0 rounded-full px-4 text-sm"
          >
            <Link to={ROUTES.category(taxonomy.id)} aria-current={active ? 'page' : undefined}>
              {taxonomy.label}
            </Link>
          </Button>
        );
      })}
    </nav>
  );
}
