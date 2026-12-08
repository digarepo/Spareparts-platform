import { Badge } from '@spareparts/ui/components/ui/badge';

import { formatDate } from '../../../lib/format';
import { AppErrorState } from '../../../shared/components/app-error-state';
import { NotFoundState } from '../../../shared/components/not-found-state';
import { useMerchantProfile } from '../hooks';

const BUSINESS_FORM_LABELS: Record<string, string> = {
  sole_proprietor: 'Sole proprietor',
  partnership: 'Partnership',
  private_limited_company: 'Private limited company',
  share_company: 'Share company',
  cooperative: 'Cooperative',
  other: 'Other',
};

const VERIFICATION_LABELS: Record<string, string> = {
  unverified: 'Unverified',
  pending_review: 'Verification pending',
  verified: 'Verified merchant',
  rejected: 'Verification rejected',
};

function verificationVariant(status: string): 'success' | 'warning' | 'destructive' | 'neutral' {
  if (status === 'verified') return 'success';
  if (status === 'pending_review') return 'warning';
  if (status === 'rejected') return 'destructive';
  return 'neutral';
}

function Row({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm text-foreground">{value?.trim() ? value : 'Not provided'}</dd>
    </div>
  );
}

/**
 * Customer-visible merchant profile page.
 *
 * @remarks Buyers use this surface to evaluate a seller before purchasing.
 * All values render exactly as declared by the merchant and governed by the
 * platform; nothing is invented client-side, and missing data is labeled
 * rather than hidden.
 */
export function MerchantProfilePage({ tenantId }: { tenantId: string }) {
  const { data, isPending, isError, error, refetch } = useMerchantProfile(tenantId);

  if (isError) return <AppErrorState error={error} onRetry={() => refetch()} />;
  if (isPending) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (!data) return <NotFoundState title="Merchant not found" />;

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-8">
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">{data.name}</h1>
          <Badge variant={verificationVariant(data.verificationStatus)}>
            {VERIFICATION_LABELS[data.verificationStatus] ?? data.verificationStatus}
          </Badge>
        </div>
        {data.description ? (
          <p className="text-sm leading-relaxed text-muted-foreground">{data.description}</p>
        ) : null}
        <p className="text-xs text-muted-foreground">
          Selling on Spareparts since {formatDate(data.memberSince)}
        </p>
      </header>

      <section aria-labelledby="merchant-legal" className="flex flex-col gap-3">
        <h2 id="merchant-legal" className="text-base font-semibold text-foreground">
          Business identity
        </h2>
        <dl className="grid gap-4 rounded-lg border border-border bg-card p-4 sm:grid-cols-2">
          <Row label="Legal business name" value={data.legalName} />
          <Row
            label="Business form"
            value={data.businessForm ? BUSINESS_FORM_LABELS[data.businessForm] : null}
          />
          <Row label="TIN" value={data.tinNumber} />
          <Row label="Commercial registration number" value={data.commercialRegistrationNumber} />
        </dl>
      </section>

      <section aria-labelledby="merchant-license" className="flex flex-col gap-3">
        <h2 id="merchant-license" className="text-base font-semibold text-foreground">
          Business license
        </h2>
        <dl className="grid gap-4 rounded-lg border border-border bg-card p-4 sm:grid-cols-2">
          <Row label="License number" value={data.businessLicenseNumber} />
          <Row
            label="License valid until"
            value={data.licenseRenewedUntil ? formatDate(data.licenseRenewedUntil) : null}
          />
        </dl>
        <p className="text-xs text-muted-foreground">
          Ethiopian businesses operate under licensed trade registration. Verification is performed
          by the platform against the merchant&apos;s declared license data.
        </p>
      </section>

      <section aria-labelledby="merchant-contact" className="flex flex-col gap-3">
        <h2 id="merchant-contact" className="text-base font-semibold text-foreground">
          Contact and location
        </h2>
        <dl className="grid gap-4 rounded-lg border border-border bg-card p-4 sm:grid-cols-2">
          <Row label="Email" value={data.contactEmail} />
          <Row label="Phone" value={data.contactPhone} />
          <Row label="Address" value={data.addressLine} />
          <Row label="City" value={data.city} />
          <Row label="Subcity or woreda" value={data.subcity} />
        </dl>
      </section>
    </div>
  );
}
