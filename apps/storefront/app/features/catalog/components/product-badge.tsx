import { Badge } from '@spareparts/ui/components/ui/badge';

/** Truthful product badge for supported listing metadata. */
export function ProductBadge({ kind }: { kind: 'new' | 'sale' | 'unavailable' }) {
  if (kind === 'new') return <Badge variant="secondary">New</Badge>;
  if (kind === 'sale') return <Badge variant="success">Sale</Badge>;
  return <Badge variant="outline">Currently unavailable</Badge>;
}
