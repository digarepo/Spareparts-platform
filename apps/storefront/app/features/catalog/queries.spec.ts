import { describe, expect, it } from 'vitest';

import { toCatalogApiPage } from './queries';

describe('toCatalogApiPage', () => {
  it('maps the storefront one-based URL page to the API zero-based page', () => {
    expect(toCatalogApiPage(1)).toBe(0);
    expect(toCatalogApiPage(2)).toBe(1);
    expect(toCatalogApiPage(10)).toBe(9);
  });

  it('fails closed to the first page for invalid low values', () => {
    expect(toCatalogApiPage(0)).toBe(0);
    expect(toCatalogApiPage(-3)).toBe(0);
  });
});
