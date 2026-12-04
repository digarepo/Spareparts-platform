import { privateStorefrontMetadata } from '../lib/seo';
import type { Route } from './+types/not-found';

import { NotFoundState } from '../shared/components/not-found-state';

export function meta(_: Route.MetaArgs) {
  return privateStorefrontMetadata(
    'Page not found',
    'The requested storefront page could not be found.',
  );
}

export default function NotFound() {
  return <NotFoundState title="Page not found" />;
}
