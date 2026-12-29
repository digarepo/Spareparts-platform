// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { VatPriceEntry, type VatPricePolicy } from './vat-price-entry';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await act(async () => {
      root.unmount();
    });
  }
  document.body.innerHTML = '';
});

const inclusivePolicy: VatPricePolicy = { priceTaxTreatment: 'inclusive', vatRate: '0.15' };

async function render(policy = inclusivePolicy) {
  const onResolutionChange = vi.fn();
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(<VatPriceEntry policy={policy} onResolutionChange={onResolutionChange} />);
  });
  const input = container.querySelector<HTMLInputElement>('input')!;
  const modeButton = (label: string) =>
    [...container.querySelectorAll('button')].find((b) => b.textContent === label)!;
  return { container, input, modeButton, onResolutionChange };
}

async function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function click(el: HTMLElement) {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

function decompositionText(container: HTMLElement) {
  return container.querySelector('dl')?.textContent ?? '';
}

describe('VatPriceEntry literal reinterpretation', () => {
  it('decomposes an inclusive entry and never rewrites the input on mode switch', async () => {
    // Independent review reproduction: ETB 1000 with VAT inclusive shows
    // 869.57 / 130.43 / 1000; switching to VAT exclusive must keep "1000"
    // (previously rewrote to 869.57 and drifted the total to 1000.01).
    const { container, input, modeButton } = await render();
    await type(input, '1000');

    const text = decompositionText(container);
    expect(text).toContain('869.57');
    expect(text).toContain('130.43');
    expect(text).toContain('1,000.00');

    await click(modeButton('VAT exclusive'));
    expect(input.value).toBe('1000');
    const after = decompositionText(container);
    expect(after).toContain('1,000.00');
    expect(after).toContain('150.00');
    expect(after).toContain('1,150.00');
    expect(after).not.toContain('1000.01');
  });

  it('stays exact through repeated toggles', async () => {
    const { container, input, modeButton } = await render();
    await type(input, '1000');
    for (let i = 0; i < 10; i += 1) {
      await click(modeButton('VAT exclusive'));
      await click(modeButton('VAT inclusive'));
    }
    expect(input.value).toBe('1000');
    expect(decompositionText(container)).toContain('130.43');
  });
});
