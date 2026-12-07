import { Link } from 'react-router';
import type { Route } from './+types/help';
import { storefrontMetadata, canonicalStorefrontUrl } from '../lib/seo';

export function meta(_: Route.MetaArgs) {
  return storefrontMetadata({
    title: 'Help',
    description: 'Get help with ordering, payment, delivery tracking, and your account.',
    canonicalUrl: canonicalStorefrontUrl('/help'),
  });
}

const sections = [
  {
    title: 'Ordering',
    items: [
      {
        q: 'Do I need an account to order?',
        a: 'No. You can browse, add to cart, and check out as a guest. Orders you place as a guest stay linked to this browser. Creating an account after checkout keeps access to them from anywhere.',
      },
      {
        q: 'Can I change my cart before ordering?',
        a: 'Yes. Your cart is a statement of intent, not a reservation. Prices and availability are confirmed again at checkout, and you review any changes explicitly before the order is placed.',
      },
      {
        q: 'Where are my orders?',
        a: 'Use the Orders link in your account. Guest orders are visible from the browser you ordered with. Signed-in customers see every order on their account.',
      },
    ],
  },
  {
    title: 'Payment',
    items: [
      {
        q: 'My payment failed. Was I charged, and is my order cancelled?',
        a: 'A failed payment does not cancel your order, and payment failure is shown separately from order status. Use the recovery action on the payment result page to try again. Do not pay again while a payment is still processing.',
      },
      {
        q: 'What currency are prices shown in?',
        a: 'All prices are shown in Ethiopian birr (ETB) as listed by the seller. The final price is always confirmed before you pay.',
      },
      {
        q: 'Is my payment confirmed before fulfilment starts?',
        a: 'Payment coverage is tracked per order. You can see the payment state of each order on its detail page, separate from fulfilment progress.',
      },
    ],
  },
  {
    title: 'Delivery and tracking',
    items: [
      {
        q: 'How do I track my order?',
        a: 'Open the order from your orders page. Each order shows its status timeline, per-seller fulfilments, shipments, and tracking events where the seller provides them.',
      },
      {
        q: 'What does confirming receipt do?',
        a: 'When your order arrives, confirming receipt on the order page tells the platform the goods reached you. Only confirm once you actually have the items.',
      },
      {
        q: 'Who delivers my order?',
        a: 'Sellers on the marketplace arrange fulfilment for their own items. Delivery times and methods can differ between sellers in the same order.',
      },
    ],
  },
  {
    title: 'Account',
    items: [
      {
        q: 'Why create an account?',
        a: 'An account preserves access to guest orders placed in this browser, keeps your addresses for faster checkout, and lets you sign in from any device.',
      },
      {
        q: 'I forgot my password.',
        a: 'Use the password reset link on the sign-in page. Reset links expire for your protection.',
      },
    ],
  },
];

/**
 * Customer help center.
 *
 * @remarks Every answer describes behavior the platform actually implements.
 * Nothing here may promise capability the system does not have: no returns
 * flow exists yet, so none is described, and seller responsibilities are
 * attributed to sellers rather than absorbed into platform promises.
 */
export default function HelpRoute() {
  return (
    <div className="mx-auto max-w-3xl space-y-8 py-8">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">Help</h1>
        <p className="text-sm text-muted-foreground">
          Answers about ordering, payment, delivery, and your account. For anything else, contact
          support with the reference shown next to the error or payment status so we can find your
          exact case.
        </p>
      </div>

      {sections.map((section) => (
        <section key={section.title} aria-label={section.title} className="space-y-3">
          <h2 className="text-lg font-semibold tracking-tight">{section.title}</h2>
          <div className="divide-y divide-border rounded-lg border border-border">
            {section.items.map((item) => (
              <details key={item.q} className="group px-4 py-3">
                <summary className="cursor-pointer list-none text-sm font-medium text-foreground marker:hidden">
                  {item.q}
                </summary>
                <p className="mt-2 text-sm leading-6 text-muted-foreground">{item.a}</p>
              </details>
            ))}
          </div>
        </section>
      ))}

      <section aria-label="More help" className="space-y-2 rounded-lg border border-border p-4">
        <h2 className="text-sm font-semibold">Still stuck?</h2>
        <p className="text-sm text-muted-foreground">
          Review the marketplace{' '}
          <Link to="/policies" className="text-primary underline underline-offset-4">
            policies
          </Link>{' '}
          for how purchases, payments, and seller responsibilities work. When contacting support,
          include the order or payment reference shown on screen.
        </p>
      </section>
    </div>
  );
}
