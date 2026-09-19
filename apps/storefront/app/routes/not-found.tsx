import type { Route } from './+types/not-found';

import { NotFoundState } from '../shared/components/not-found-state';

export function meta({}: Route.MetaArgs) {
  return [{ title: 'Page not found — Spareparts' }];
}

export default function NotFound() {
  return <NotFoundState title="Page not found" />;
}
