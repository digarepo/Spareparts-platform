import { describe, expect, it } from 'vitest';
import { parseMerchantOrdersSearchParams } from './index';

describe('parseMerchantOrdersSearchParams', () => {
  it('parses shareable filter, pagination, and date-range state', () => {
    expect(
      parseMerchantOrdersSearchParams(
        new URLSearchParams(
          'page=2&page_size=50&q=01M8&status=confirmed&created_from=2026-12-01&created_to=2026-12-02',
        ),
      ),
    ).toEqual({
      pageIndex: 1,
      pageSize: 50,
      search: '01M8',
      status: 'confirmed',
      dateFrom: '2026-12-01',
      dateTo: '2026-12-02',
    });
  });

  it('falls back to safe defaults for missing or invalid values', () => {
    expect(parseMerchantOrdersSearchParams(new URLSearchParams())).toEqual({
      pageIndex: 0,
      pageSize: 20,
      search: undefined,
      status: undefined,
      dateFrom: undefined,
      dateTo: undefined,
    });
    expect(
      parseMerchantOrdersSearchParams(new URLSearchParams('page=abc&page_size=-3')).pageIndex,
    ).toBe(0);
  });
});
