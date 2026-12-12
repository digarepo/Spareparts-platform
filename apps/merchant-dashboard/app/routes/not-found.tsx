/**
 * Renders the guarded not-found state for paths outside the admin route inventory.
 */

import { FileQuestion } from 'lucide-react';

import { OperationalState } from '../components/states/operational-state';
import { formatMerchantDocumentTitle } from '../lib/navigation';

/**
 * Provides document metadata for the guarded not-found route.
 *
 * @returns The title and description metadata for the route.
 */
export function meta() {
  return [
    { title: formatMerchantDocumentTitle('Page not found') },
    { name: 'description', content: 'The requested administrative page does not exist.' },
  ];
}

/**
 * Renders a safe not-found state without implying which protected resources exist.
 *
 * @returns The guarded administrative not-found page.
 */
export default function MerchantNotFoundRoute() {
  return (
    <OperationalState
      icon={<FileQuestion className="size-4" aria-hidden="true" />}
      tone="neutral"
      title="Page not found"
      description="The requested administrative page or record does not exist."
    />
  );
}
