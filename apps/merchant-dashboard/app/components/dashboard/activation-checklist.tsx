import { CheckCircle2, Circle, ListChecks } from 'lucide-react';
import { Link } from 'react-router';

import { Badge } from '@spareparts/ui/components/ui/badge';
import type { TenantDashboardActivation } from '@spareparts/contracts/tenant';

import { MerchantButton } from '../page';

interface ActivationChecklistProps {
  activation: TenantDashboardActivation;
}

interface ActivationStep {
  key: string;
  title: string;
  description: string;
  complete: boolean;
  href: string;
  actionLabel: string;
}

/**
 * Guided storefront activation checklist backed entirely by server-measured tenant state.
 *
 * @remarks There is intentionally no dismissal or manual completion control. The
 * checklist leaves the screen only when the dashboard aggregation proves that
 * every required record exists.
 *
 * @param props - Component props.
 * @param props.activation - Server-computed activation state.
 * @returns The activation checklist, or `null` once setup is complete.
 */
export function ActivationChecklist({ activation }: ActivationChecklistProps) {
  if (activation.setupComplete) return null;

  const steps: ActivationStep[] = [
    {
      key: 'compliance-profile',
      title: 'Complete compliance profile',
      description:
        'Add your legal identity, business form, TIN, commercial registration, license number, and license renewal date.',
      complete: activation.complianceProfileComplete,
      href: '/settings/verification',
      actionLabel: 'Open verification settings',
    },
    {
      key: 'license-documents',
      title: 'Upload license documents',
      description:
        activation.activeComplianceDocumentCount > 0
          ? `${activation.activeComplianceDocumentCount} active ${activation.activeComplianceDocumentCount === 1 ? 'document is' : 'documents are'} available for platform review.`
          : 'Upload scanned licensing evidence for platform verification review.',
      complete: activation.activeComplianceDocumentCount > 0,
      href: '/settings/documents',
      actionLabel: 'Manage documents',
    },
    {
      key: 'first-product',
      title: 'Create first product',
      description:
        activation.productCount > 0
          ? `${activation.productCount} ${activation.productCount === 1 ? 'product exists' : 'products exist'} in your catalog.`
          : 'Create the product and initial sellable variant customers can buy.',
      complete: activation.productCount > 0,
      href: '/products',
      actionLabel: 'Open products',
    },
    {
      key: 'publish-product',
      title: 'Publish to the storefront',
      description:
        activation.publishedProductCount > 0
          ? `${activation.publishedProductCount} ${activation.publishedProductCount === 1 ? 'product is' : 'products are'} visible in the storefront.`
          : 'Publish a ready product so customers can find it and place orders.',
      complete: activation.publishedProductCount > 0,
      href: '/products',
      actionLabel: 'Review products',
    },
  ];
  const completeCount = steps.filter((step) => step.complete).length;
  const nextStep = steps.find((step) => !step.complete);
  const incompleteSteps = steps.filter((step) => !step.complete);
  // Once the storefront carries live products, onboarding is over: any
  // remaining items are compliance obligations, presented compactly rather
  // than as a first-run checklist.
  const selling = activation.productCount > 0 && activation.publishedProductCount > 0;

  if (selling) {
    return (
      <section
        className="rounded-xl border bg-card p-4 sm:p-5"
        aria-labelledby="compliance-notice-title"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2
              id="compliance-notice-title"
              className="flex items-center gap-2 text-base font-semibold"
            >
              <ListChecks aria-hidden="true" className="size-5 text-status-warning" />
              Compliance needs attention
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {activation.complianceProfileComplete
                ? 'Your compliance profile fields are complete. The remaining obligations below keep your storefront listing active; leaving them incomplete can pause it.'
                : 'These compliance obligations keep your storefront listing active; leaving them incomplete can pause it. Each item reflects what is actually missing in your store data.'}
            </p>
          </div>
          <Badge variant="warning">
            {incompleteSteps.length} remaining
          </Badge>
        </div>
        <ul className="mt-3 divide-y divide-border" aria-label="Outstanding compliance items">
          {incompleteSteps.map((step) => (
            <li key={step.key} className="flex items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <p className="text-sm font-medium">{step.title}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{step.description}</p>
              </div>
              <MerchantButton asChild type="button" variant="outline" size="sm" className="shrink-0">
                <Link to={step.href}>{step.actionLabel}</Link>
              </MerchantButton>
            </li>
          ))}
        </ul>
      </section>
    );
  }

  return (
    <section
      className="rounded-xl border bg-card p-4 sm:p-5"
      aria-labelledby="activation-checklist-title"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="max-w-2xl">
          <h2
            id="activation-checklist-title"
            className="flex items-center gap-2 text-base font-semibold"
          >
            <ListChecks aria-hidden="true" className="size-5 text-primary" />
            Start selling on the storefront
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Your store is approved. Complete these steps to make your first product visible to
            customers. Progress is measured from your live store data.
          </p>
        </div>
        <Badge variant="warning">
          {completeCount} of {steps.length} complete
        </Badge>
      </div>

      <ol className="mt-5 space-y-3" aria-label="Storefront activation steps">
        {steps.map((step, index) => {
          const isNext = nextStep?.key === step.key;
          return (
            <li
              key={step.key}
              className={`flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between ${
                isNext ? 'border-primary/40 bg-primary/5' : 'bg-background'
              }`}
            >
              <div className="flex min-w-0 gap-3">
                <div className="mt-0.5 shrink-0">
                  {step.complete ? (
                    <CheckCircle2 aria-hidden="true" className="size-5 text-status-success" />
                  ) : (
                    <Circle aria-hidden="true" className="size-5 text-muted-foreground" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-medium">
                      {index + 1}. {step.title}
                    </h3>
                    {step.complete ? <Badge variant="success">Complete</Badge> : null}
                    {!step.complete && isNext ? <Badge variant="secondary">Next step</Badge> : null}
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">{step.description}</p>
                </div>
              </div>
              {!step.complete ? (
                <MerchantButton
                  asChild
                  type="button"
                  variant={isNext ? 'default' : 'outline'}
                  size="sm"
                  className="shrink-0"
                >
                  <Link to={step.href}>{step.actionLabel}</Link>
                </MerchantButton>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
