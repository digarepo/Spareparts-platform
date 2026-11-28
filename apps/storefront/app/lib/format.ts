/**
 * Storefront formatting helpers.
 *
 * @remarks
 * - CurrencyAmount strings ("123.45") are parsed defensively; invalid
 *   input renders as em dash rather than a fabricated number.
 */

const ETB = new Intl.NumberFormat('en-ET', {
  style: 'currency',
  currency: 'ETB',
  currencyDisplay: 'narrowSymbol',
});

export function formatMoney(amount: string | number | undefined | null): string {
  if (amount === undefined || amount === null) return '—';
  const value = typeof amount === 'string' ? Number.parseFloat(amount) : amount;
  if (!Number.isFinite(value)) return '—';
  return ETB.format(value);
}

export function formatDate(iso: string | undefined | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-ET', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}
