/**
 * Inline degraded state for secondary detail-page queries.
 *
 * @remarks
 * - **Scope:** merchant-dashboard presentation.
 * - **Authority:** caller-supplied section label; the query error and retry.
 * - **Invariants:** a failed secondary query never renders as empty or missing
 *   data — the section states its unavailability explicitly and offers retry.
 */

import { describeAdminError } from '../../lib/errors/error-view';
import { MerchantButton } from '../page/merchant-button';
import { DegradedDataBanner } from './degraded-data-banner';

interface SectionQueryErrorProps {
  section: string;
  error: unknown;
  onRetry: () => void;
}

/**
 * Renders an explicit unavailable-data state for one detail-page section.
 *
 * @param props - Component props.
 * @param props.section - Human-readable section name, for example "Shipments".
 * @param props.error - The query error, used for the safe support reference.
 * @param props.onRetry - Recovery callback re-fetching the section query.
 * @returns The degraded section aside element.
 */
export function SectionQueryError({ section, error, onRetry }: SectionQueryErrorProps) {
  const view = describeAdminError(error);

  return (
    <DegradedDataBanner
      kind="unavailable"
      title={`${section} are unavailable`}
      description="This section could not be loaded. Other verified sections remain visible, and no replacement or guessed data is shown."
      correlationId={view.correlationId}
      action={
        <MerchantButton type="button" onClick={onRetry}>
          Try again
        </MerchantButton>
      }
    />
  );
}
