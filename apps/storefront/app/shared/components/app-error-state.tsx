import { ApiError, ContractValidationError } from '../../lib/api';

/**
 * Explicit error surface (STOREUI12-009).
 *
 * @remarks
 * Shows a support-friendly correlation reference whenever the API
 * provided one — never fabricates details.
 */
export function AppErrorState({
  error,
  title = 'Something went wrong',
  onRetry,
}: {
  error: unknown;
  title?: string;
  onRetry?: () => void;
}) {
  const correlationId =
    error instanceof ApiError || error instanceof ContractValidationError
      ? error.correlationId
      : undefined;

  const message =
    error instanceof Error ? error.message : 'An unexpected error occurred.';

  return (
    <div
      role="alert"
      className="mx-auto flex max-w-md flex-col items-center gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-6 py-10 text-center"
    >
      <h2 className="text-base font-semibold text-foreground">{title}</h2>
      <p className="text-sm text-muted-foreground">{message}</p>
      {correlationId && (
        <p className="font-mono text-xs text-muted-foreground">
          Reference: {correlationId}
        </p>
      )}
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-2 inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
        >
          Try again
        </button>
      )}
    </div>
  );
}
