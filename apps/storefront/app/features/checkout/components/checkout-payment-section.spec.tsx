// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CheckoutPaymentSection } from './checkout-payment-section';

/**
 * Payment-method availability is driven by the server's configured provider
 * capabilities: cash on delivery stays selectable, online methods disable.
 */
describe('CheckoutPaymentSection availability', () => {
  let container: HTMLDivElement;
  let root: Root;

  async function render(availableMethods: readonly string[]) {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () =>
      root.render(
        <CheckoutPaymentSection
          value="cash_on_delivery"
          onChange={vi.fn()}
          availableMethods={availableMethods}
        />,
      ),
    );
  }

  function radio(value: string): HTMLInputElement {
    const element = container.querySelector<HTMLInputElement>(`input[value="${value}"]`);
    expect(element).toBeTruthy();
    return element!;
  }

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it('keeps cash on delivery selectable while all online methods are disabled', async () => {
    await render([]);
    expect(radio('cash_on_delivery').disabled).toBe(false);
    expect(radio('bank_transfer').disabled).toBe(true);
    expect(radio('mobile_money').disabled).toBe(true);
    expect(container.textContent).toContain('Not available on this shop right now.');
  });

  it('enables only the online methods reported by the provider', async () => {
    await render(['mobile_money']);
    expect(radio('cash_on_delivery').disabled).toBe(false);
    expect(radio('mobile_money').disabled).toBe(false);
    expect(radio('bank_transfer').disabled).toBe(true);
  });

  it('preserves the full selection when the provider enables all methods', async () => {
    await render(['mobile_money', 'bank_transfer']);
    expect(radio('cash_on_delivery').disabled).toBe(false);
    expect(radio('mobile_money').disabled).toBe(false);
    expect(radio('bank_transfer').disabled).toBe(false);
  });
});
