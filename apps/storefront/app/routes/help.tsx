import type { Route } from './+types/help';
import { storefrontMetadata, canonicalStorefrontUrl } from '../lib/seo';

export function meta(_: Route.MetaArgs) {
  return storefrontMetadata({
    title: 'Help',
    description: 'Get help with orders, checkout, payment recovery, and account access.',
    canonicalUrl: canonicalStorefrontUrl('/help'),
  });
}

export default function HelpRoute() {
  return (
    <div className="mx-auto max-w-2xl space-y-4 py-8">
      <h1 className="text-2xl font-semibold">Help</h1>
      <p className="text-sm text-muted-foreground">
        You can browse, cart, and checkout as a guest. If payment fails, use the recovery action on
        the failure page instead of paying again while a payment is still processing.
      </p>
      <p className="text-sm text-muted-foreground">
        For support, provide the reference shown with the error or payment status.
      </p>
    </div>
  );
}
