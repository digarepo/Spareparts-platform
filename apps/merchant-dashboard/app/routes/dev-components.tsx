/**
 * Interactive development-only component catalogue.
 *
 * @remarks
 * - **Scope:** merchant-dashboard local development and physical-device review.
 * - **Exclusion:** registered only when `import.meta.env.DEV` is true; the
 *   production bundle contains no route, no code and no fixture data.
 * - **Purpose:** live rendered specimens of the program's reusable
 *   components across transaction states, widths and both themes, so design
 *   review exercises real rendering instead of static documentation.
 */

import { useState } from 'react';

import { Badge } from '@spareparts/ui/components/ui/badge';
import { Input } from '@spareparts/ui/components/ui/input';
import { Field, FieldDescription, FieldLabel } from '@spareparts/ui/components/ui/field';
import { useTheme } from '@spareparts/ui/providers/theme-provider';

import { OrderMobileCardList } from '../components/orders/order-mobile-card-list';
import { PaymentMobileCardList } from '../components/payments/payment-mobile-card-list';
import { StaffMobileCardList } from '../components/staff/staff-mobile-card-list';
import { MobilePagination } from '../components/lists/mobile-pagination';
import { VatPriceEntry } from '../components/catalog/vat-price-entry';
import { PublishReadinessCard } from '../components/catalog/publish-readiness';
import type { MerchantProductDetail } from '../lib/catalog/catalog';

/* --------------------------------------------------------------------------
 * Fixture data: realistic operational shapes, including long stress strings.
 * ----------------------------------------------------------------------- */

const noop = () => undefined;

const fixturePayments = {
  payments: [
    {
      id: '01MEXAMPLEPAYMENT00000001',
      orderId: '01MEXAMPLEORDER000000001',
      status: 'succeeded' as const,
      provider: 'chapa' as const,
      method: 'mobile_money' as const,
      amount: { amountMinor: 15000, currency: 'ETB' },
      orderPaymentCount: 1,
      createdAt: '2026-12-21T18:48:01.000Z',
      updatedAt: '2026-12-21T18:49:12.000Z',
    },
    {
      id: '01MEXAMPLEPAYMENT00000002',
      orderId: '01MEXAMPLEORDER000000002',
      status: 'failed' as const,
      provider: 'chapa' as const,
      method: 'mobile_money' as const,
      amount: { amountMinor: 246050, currency: 'ETB' },
      latestFailureReason: 'Provider reported payment failure',
      orderPaymentCount: 2,
      createdAt: '2026-12-20T09:12:40.000Z',
      updatedAt: '2026-12-20T09:13:02.000Z',
    },
    {
      id: '01MEXAMPLEPAYMENT00000003',
      orderId: '01MEXAMPLEORDER000000003',
      status: 'processing' as const,
      provider: 'chapa' as const,
      amount: { amountMinor: 8900, currency: 'ETB' },
      orderPaymentCount: 1,
      createdAt: '2026-12-21T20:02:11.000Z',
      updatedAt: '2026-12-21T20:02:11.000Z',
    },
  ],
  pagination: { page: 1, limit: 20, total: 3, totalPages: 1 },
};

const fixtureOrders = {
  orders: [
    {
      id: '01MEXAMPLEORDER000000010',
      status: 'pending',
      createdAt: '2026-12-21T19:30:00.000Z',
      totalAmount: '452.00',
      totalItems: 3,
      lineCount: 2,
      paymentStatus: 'unpaid',
      fulfillmentStatus: 'not_started',
      liveFulfillmentCount: 0,
      firstLine: {
        productName: 'Front brake pad set, Toyota Corolla E140 2006 to 2013, ceramic',
        variantName: 'Standard',
        quantity: 2,
      },
    },
    {
      id: '01MEXAMPLEORDER000000011',
      status: 'completed',
      createdAt: '2026-12-19T14:02:00.000Z',
      totalAmount: '1150.00',
      totalItems: 1,
      lineCount: 1,
      paymentStatus: 'paid',
      fulfillmentStatus: 'not_started',
      liveFulfillmentCount: 0,
      firstLine: {
        productName: 'Oil filter with an extremely long stress-testing product name that keeps wrapping',
        variantName: 'OEM specification with extended stress-testing variant designation',
        quantity: 1,
      },
    },
  ],
  pagination: { page: 1, limit: 20, total: 2, totalPages: 1 },
};

const fixtureStaff = {
  staff: [
    {
      id: '01MEXAMPLESTAFF0000000001',
      email: 'finance.reviewer@merchant-a.test',
      displayName: null,
      roles: [{ code: 'finance', name: 'Finance Viewer' }],
      status: 'active',
      createdAt: '2026-11-02T10:00:00.000Z',
      lastLoginAt: '2026-12-21T17:44:00.000Z',
    },
    {
      id: '01MEXAMPLESTAFF0000000002',
      email: 'inventory.lead.with.a.long.address@merchant-a.test',
      displayName: 'Hanna Gebru',
      roles: [{ code: 'inventory_manager', name: 'Inventory Manager' }],
      status: 'active',
      createdAt: '2026-12-01T08:30:00.000Z',
      lastLoginAt: null,
    },
  ],
  pagination: { page: 1, pageSize: 20, total: 2, totalPages: 1 },
  filters: {
    roles: [
      { code: 'finance', name: 'Finance Viewer' },
      { code: 'inventory_manager', name: 'Inventory Manager' },
    ],
    statuses: ['active', 'suspended', 'closed'],
  },
};

const fixturePolicy = {
  priceTaxTreatment: 'inclusive' as const,
  vatRate: '0.15',
  currency: 'ETB',
};

const fixtureDraftProduct = {
  id: '01MEXAMPLEPRODUCT00000001',
  name: 'Brake pad set, front',
  slug: 'brake-pad-set-front',
  description: null,
  status: 'draft' as const,
  publishedAt: null,
  createdAt: '2026-12-21T10:00:00.000Z',
  updatedAt: '2026-12-21T10:00:00.000Z',
  variants: [
    {
      id: '01MEXAMPLEVARIANT00000001',
      sku: 'BP-E140-F',
      name: 'Standard',
      description: null,
      price: 150,
      availability: { tracked: true, sellable: true, quantity: 24 },
    },
  ],
  media: [],
} as unknown as MerchantProductDetail;

/* --------------------------------------------------------------------------
 * Catalogue primitives.
 * ----------------------------------------------------------------------- */

function Specimen({
  title,
  note,
  width,
  children,
}: {
  title: string;
  note?: string;
  width?: number;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-2">
      <div>
        <h3 className="text-sm font-semibold">{title}</h3>
        {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
      </div>
      {width ? (
        <div
          className="overflow-hidden rounded-xl border border-dashed border-border p-3"
          style={{ width, maxWidth: '100%' }}
        >
          <p className="mb-2 text-xs text-muted-foreground">{width}px frame</p>
          {children}
        </div>
      ) : (
        children
      )}
    </section>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-5 border-t border-border pt-6">
      <h2 className="text-base font-bold">{title}</h2>
      {children}
    </div>
  );
}

export default function DevComponentsPage() {
  // The development guard evaluates at bundle compile time: outside
  // development the catalogue renders the same not-found surface as any
  // unknown route, so nothing in this module is reachable in production.
  if (!import.meta.env.DEV) {
    return (
      <main className="mx-auto max-w-2xl px-4 py-16 text-center">
        <h1 className="text-lg font-bold">Page not found</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          This page does not exist in this build.
        </p>
      </main>
    );
  }
  return <DevComponentsCatalogue />;
}

function DevComponentsCatalogue() {
  const { theme, setTheme } = useTheme();
  const [page, setPage] = useState(0);
  const [resolution, setResolution] = useState<{ storedPrice: string | null; isValid: boolean }>({
    storedPrice: null,
    isValid: true,
  });

  return (
    <main className="mx-auto max-w-2xl space-y-8 px-4 pb-16 pt-6">
      <header className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Development only
        </p>
        <h1 className="text-xl font-bold">Component catalogue</h1>
        <p className="text-sm text-muted-foreground">
          Live specimens of the merchant design system across states, widths and themes. This page
          exists only in development builds and is excluded from production.
        </p>
        <div className="flex items-center gap-2 pt-1">
          <span className="text-xs text-muted-foreground">Theme: {theme}</span>
          {(['light', 'dark', 'system'] as const).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setTheme(value)}
              className={`min-h-9 rounded-md border px-3 text-xs font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70 ${
                theme === value ? 'border-primary bg-primary/10' : 'border-border'
              }`}
            >
              {value}
            </button>
          ))}
        </div>
      </header>

      <Section title="Lists across transaction states">
        <Specimen title="Payment cards, populated" note="Amount-first, order reference, repeated-episode disclosure.">
          <PaymentMobileCardList
            data={fixturePayments as never}
            isPending={false}
            isError={false}
            hasActiveFilters={false}
            onRetry={noop}
          />
        </Specimen>
        <div className="grid gap-5 sm:grid-cols-2">
          <Specimen title="Loading">
            <PaymentMobileCardList
              data={undefined}
              isPending
              isError={false}
              hasActiveFilters={false}
              onRetry={noop}
            />
          </Specimen>
          <Specimen title="Error with recovery">
            <PaymentMobileCardList
              data={undefined}
              isPending={false}
              isError
              hasActiveFilters={false}
              onRetry={noop}
            />
          </Specimen>
        </div>
        <Specimen title="Order cards" note="Product-first, status pair, long-string stress.">
          <OrderMobileCardList
            data={fixtureOrders as never}
            isPending={false}
            isError={false}
            hasActiveFilters={false}
            onRetry={noop}
          />
        </Specimen>
        <Specimen title="Staff cards" note="Email fallback when no display name, readable role labels.">
          <StaffMobileCardList
            data={fixtureStaff as never}
            isPending={false}
            isError={false}
            hasActiveFilters={false}
            onRetry={noop}
          />
        </Specimen>
        <Specimen title="Width stress" width={320}>
          <PaymentMobileCardList
            data={fixturePayments as never}
            isPending={false}
            isError={false}
            hasActiveFilters={false}
            onRetry={noop}
          />
        </Specimen>
      </Section>

      <Section title="Navigation">
        <Specimen title="Shared mobile pagination" note="Mid-collection state; single pages render nothing.">
          <MobilePagination label="Specimen pagination" pageIndex={page} totalPages={4} onPageChange={setPage} />
        </Specimen>
      </Section>

      <Section title="Forms">
        <Specimen
          title="VAT price entry"
          note="Segmented inclusive/exclusive, live decomposition, drift-free conversion."
        >
          <VatPriceEntry
            policy={fixturePolicy as never}
            inputId="catalogue-price"
            onResolutionChange={setResolution}
          />
          <p className="mt-2 text-xs text-muted-foreground">
            Resolved stored price: {resolution.storedPrice ?? 'none'} (valid:{' '}
            {String(resolution.isValid)})
          </p>
        </Specimen>
        <Specimen title="Field states">
          <div className="grid gap-4">
            <Field className="grid gap-2">
              <FieldLabel className="text-xs font-medium" htmlFor="catalogue-input">
                Standard input
              </FieldLabel>
              <Input id="catalogue-input" placeholder="Hint text in regular weight" />
              <FieldDescription>Helper copy linked through aria-describedby.</FieldDescription>
            </Field>
            <Field className="grid gap-2">
              <FieldLabel className="text-xs font-medium" htmlFor="catalogue-input-error">
                Invalid input
              </FieldLabel>
              <Input
                id="catalogue-input-error"
                aria-invalid="true"
                aria-describedby="catalogue-input-error-message"
                defaultValue="bad value"
              />
              <FieldDescription id="catalogue-input-error-message" className="text-destructive">
                Validation copy in destructive, linked to the control.
              </FieldDescription>
            </Field>
          </div>
        </Specimen>
      </Section>

      <Section title="Transaction states">
        <Specimen title="Semantic badges" note="Color always paired with a text label.">
          <div className="flex flex-wrap gap-2">
            <Badge variant="success">Published</Badge>
            <Badge variant="warning">Pending</Badge>
            <Badge variant="destructive">Failed</Badge>
            <Badge variant="secondary">Draft</Badge>
            <Badge variant="outline">Cancelled</Badge>
          </div>
        </Specimen>
      </Section>

      <Section title="Guided workflows">
        <Specimen
          title="Publishing readiness"
          note="Requirements honest, optional items never blocking, anchors into detail sections."
        >
          <PublishReadinessCard product={fixtureDraftProduct} />
        </Specimen>
      </Section>

      <Section title="Permissions and recovery">
        <Specimen title="Permission-gated action" note="Specimen of the suppression contract.">
          <div className="rounded-xl border border-border bg-card p-4">
            <p className="text-sm font-medium">Without act:catalog</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Mutations are suppressed rather than failing later: the action does not render, and the
              surface explains why instead of offering a control that would be refused.
            </p>
            <button
              type="button"
              disabled
              className="mt-3 min-h-11 w-full rounded-lg bg-primary text-sm font-semibold text-primary-foreground opacity-50"
            >
              Edit details
            </button>
          </div>
        </Specimen>
        <Specimen title="Degraded dependency" note="Recovery copy names the dependency and offers retry.">
          <div className="rounded-xl border border-border bg-card p-6 text-center" role="alert">
            <p className="text-sm font-medium">This section is temporarily unavailable</p>
            <p className="mt-1 text-sm text-muted-foreground">
              The pricing policy could not be loaded. Amounts cannot be entered safely without
              knowing how tax applies.
            </p>
            <button
              type="button"
              className="mt-4 min-h-11 w-full rounded-lg border border-border text-sm font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70"
            >
              Try again
            </button>
          </div>
        </Specimen>
      </Section>
    </main>
  );
}
