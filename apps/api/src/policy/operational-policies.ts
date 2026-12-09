export const CART_LIFETIME_DAYS = 30;
export const CART_MAX_LINE_QUANTITY = 999;
export const CART_MAX_LINES = 100;
export const DEFAULT_RESERVATION_HOLD_MS = 60 * 60 * 1000;
export const RECONCILIATION_MAX_BATCH_SIZE = 100;

function configuredNumber(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= 0 ? Math.min(24 * 60, value) : fallback;
}

export function getReconciliationDefaults() {
  return {
    olderThanMinutes: configuredNumber('PAYMENT_RECONCILIATION_MIN_AGE_MINUTES', 5),
    limit: Math.max(
      1,
      Math.min(
        RECONCILIATION_MAX_BATCH_SIZE,
        configuredNumber('PAYMENT_RECONCILIATION_BATCH_LIMIT', 25),
      ),
    ),
  };
}
