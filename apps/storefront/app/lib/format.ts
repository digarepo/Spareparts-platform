/**
 * Storefront formatting helpers.
 *
 * @remarks
 * - CurrencyAmount strings ("123.45") are parsed defensively; invalid
 *   input renders as em dash rather than a fabricated number.
 */

import {
  formatDate as sharedFormatDate,
  formatDateTime as sharedFormatDateTime,
  formatMoney as sharedFormatMoney,
} from '@spareparts/ui/lib/format';
export { formatPhone, EthiopianPhoneSchema } from '@spareparts/contracts/checkout';

export function formatMoney(amount: string | number | undefined | null): string {
  return sharedFormatMoney(amount) ?? 'Not available';
}

export function formatDate(iso: string | undefined | null): string {
  return sharedFormatDate(iso) ?? 'Not available';
}

export function formatDateTime(iso: string | undefined | null): string {
  return sharedFormatDateTime(iso) ?? 'Not available';
}
