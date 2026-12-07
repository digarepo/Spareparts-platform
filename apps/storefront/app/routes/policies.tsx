import type { Route } from './+types/policies';
import { storefrontMetadata, canonicalStorefrontUrl } from '../lib/seo';

export function meta(_: Route.MetaArgs) {
  return storefrontMetadata({
    title: 'Policies',
    description: 'How purchases, payments, sellers, and your data work on this marketplace.',
    canonicalUrl: canonicalStorefrontUrl('/policies'),
  });
}

const sections = [
  {
    title: 'Purchases',
    paragraphs: [
      'This marketplace connects buyers with independent sellers. Each seller lists, prices, and fulfils their own items. When an order contains items from several sellers, each seller fulfils their part separately.',
      'Cart contents are customer intent, not a reservation. Prices and availability may change before checkout. The checkout review shows any changes, and the order is only placed when you explicitly confirm it.',
      'Once placed, an order moves through visible states (confirmed, processing, shipped, delivered, or cancelled where applicable). You can follow the exact timeline on the order page.',
    ],
  },
  {
    title: 'Payments',
    paragraphs: [
      'Payment is collected per order at checkout in Ethiopian birr (ETB). Payment outcomes are tracked separately from order status: a failed payment does not cancel the order, and a processing payment is shown as still in progress rather than as success or failure.',
      'If a payment attempt fails, use the recovery action shown on the payment result page. Starting a second payment while one is still processing can lead to duplicate charges, so the checkout prevents it.',
      'The payment coverage of each order is visible on its detail page, so you can always see what has been paid against what the order totals.',
    ],
  },
  {
    title: 'Delivery and receipt',
    paragraphs: [
      'Sellers are responsible for fulfilling and shipping their items. Where a seller provides tracking details, shipments and tracking events appear on your order page.',
      'Confirming receipt is a meaningful action: it tells the platform the goods physically reached you. Only confirm receipt after you have the items in hand.',
    ],
  },
  {
    title: 'Your data',
    paragraphs: [
      'Guest checkout works through a browser-bound token rather than an account. Orders placed this way stay accessible from the same browser. Creating an account attaches them to you permanently.',
      'Account email addresses are verified before they can be used for security-sensitive actions. Passwords are stored only as cryptographic hashes and are never visible to anyone, including platform staff.',
      'Payment card or mobile money details are handled by the payment provider. This marketplace does not store your instrument details.',
    ],
  },
  {
    title: 'Problems with an order',
    paragraphs: [
      'If something is wrong with an order, contact support with the order reference. Every order, payment, and error carries a reference so your exact case can be looked up without guesswork.',
      'Questions about a specific item, its condition, or its delivery arrangement are ultimately the responsibility of the seller who listed it. The platform keeps the complete record of what was listed, ordered, and paid so disputes can be resolved on facts.',
    ],
  },
];

/**
 * Marketplace policies.
 *
 * @remarks These statements describe actual implemented system behavior and
 * the marketplace division of responsibility. Nothing here may invent legal
 * commitments the business has not adopted or capabilities the system does
 * not have; when real legal documents are adopted they should replace or
 * augment these behavior statements deliberately.
 */
export default function PoliciesRoute() {
  return (
    <div className="mx-auto max-w-3xl space-y-8 py-8">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">Policies</h1>
        <p className="text-sm text-muted-foreground">
          How purchases, payments, sellers, and your data actually work on this marketplace.
        </p>
      </div>

      {sections.map((section) => (
        <section key={section.title} aria-label={section.title} className="space-y-3">
          <h2 className="text-lg font-semibold tracking-tight">{section.title}</h2>
          <div className="space-y-3">
            {section.paragraphs.map((paragraph, index) => (
              <p key={index} className="text-sm leading-6 text-muted-foreground">
                {paragraph}
              </p>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
