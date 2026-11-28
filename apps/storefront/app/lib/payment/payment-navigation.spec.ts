import { describe, expect, it } from 'vitest';

import { buildPaymentNavigationUrls } from './payment-client';

describe('hosted-checkout navigation URLs', () => {
  it('builds same-origin success and cancellation returns for the complete order group', () => {
    const urls = buildPaymentNavigationUrls(
      ['01J2QZK1X7Y8Z9A2B3C4D5E6F8', '01J2QZK1X7Y8Z9A2B3C4D5E6F9'],
      'http://localhost:5173',
    );

    expect(urls.returnUrl).toBe(
      'http://localhost:5173/checkout/success?orders=01J2QZK1X7Y8Z9A2B3C4D5E6F8%2C01J2QZK1X7Y8Z9A2B3C4D5E6F9&payment=1',
    );
    expect(urls.cancelUrl).toBe(
      'http://localhost:5173/checkout/failure?orders=01J2QZK1X7Y8Z9A2B3C4D5E6F8%2C01J2QZK1X7Y8Z9A2B3C4D5E6F9&payment=1',
    );
  });

  it('preserves the deployed storefront origin', () => {
    const urls = buildPaymentNavigationUrls(['order'], 'https://shop.example.com');
    expect(new URL(urls.returnUrl).origin).toBe('https://shop.example.com');
    expect(new URL(urls.cancelUrl).origin).toBe('https://shop.example.com');
  });
});
