import type { Route } from './+types/policies';
import { storefrontMetadata, canonicalStorefrontUrl } from '../lib/seo';

export function meta(_: Route.MetaArgs) {
  return storefrontMetadata({
    title: 'Policies',
    description: 'Review marketplace purchase, payment, and privacy policies.',
    canonicalUrl: canonicalStorefrontUrl('/policies'),
  });
}

export default function PoliciesRoute() {
  return (
    <div className="mx-auto max-w-2xl space-y-4 py-8">
      <h1 className="text-2xl font-semibold">Policies</h1>
      <p className="text-sm text-muted-foreground">
        Cart contents are customer intent and may change in price or availability before checkout.
        Review and confirm changes before placing an order.
      </p>
      <p className="text-sm text-muted-foreground">
        Payment failure does not cancel an order. Payment outcomes are shown separately from order
        status.
      </p>
    </div>
  );
}
