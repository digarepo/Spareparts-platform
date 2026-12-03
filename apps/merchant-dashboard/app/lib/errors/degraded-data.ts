import { describeAdminError, type SafeAdminErrorView } from './error-view';

export type MerchantDataDegradation =
  | { mode: 'none' }
  | { mode: 'hidden'; view: SafeAdminErrorView }
  | { mode: 'stale'; view: SafeAdminErrorView }
  | { mode: 'unavailable'; view: SafeAdminErrorView };

const staleCapableKinds = new Set(['network', 'server', 'rate-limited']);

export function evaluateAdminDataDegradation(
  error: unknown,
  hasPreviouslyVerifiedData: boolean,
): MerchantDataDegradation {
  if (!error) return { mode: 'none' };

  const view = describeAdminError(error);
  if (!staleCapableKinds.has(view.kind)) return { mode: 'hidden', view };

  return {
    mode: hasPreviouslyVerifiedData ? 'stale' : 'unavailable',
    view,
  };
}

export function degradedBannerDescription(degradation: MerchantDataDegradation): string {
  if (degradation.mode === 'stale') {
    return 'The latest refresh failed. Previously verified information remains visible only with this explicit stale-data warning.';
  }

  if (degradation.mode === 'unavailable') {
    return 'Current information cannot be loaded. No replacement or guessed data is shown.';
  }

  return 'Unverified or inaccessible information is not shown.';
}
