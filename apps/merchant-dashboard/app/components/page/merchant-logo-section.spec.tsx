// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MerchantLogoSection } from './merchant-logo-section';

const uploadMock = vi.fn();
const removeMock = vi.fn();

vi.mock('../../lib/settings', () => ({
  useMerchantLogoUploadMutation: () => ({
    mutateAsync: uploadMock,
    isPending: false,
  }),
  useMerchantLogoRemoveMutation: () => ({
    mutateAsync: removeMock,
    isPending: false,
  }),
}));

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

beforeEach(() => {
  uploadMock.mockReset();
  removeMock.mockReset();
});

function renderSection(props: { logoUrl: string | null; storeName?: string; canAct?: boolean }) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  act(() => {
    root.render(
      <MemoryRouter>
        <MerchantLogoSection
          logoUrl={props.logoUrl}
          storeName={props.storeName ?? 'Mekina Parts'}
          canAct={props.canAct ?? true}
        />
      </MemoryRouter>,
    );
  });
  return container;
}

describe('MerchantLogoSection', () => {
  it('renders the initials fallback when no logo exists', () => {
    const container = renderSection({ logoUrl: null });

    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain('MP');
    expect(container.textContent).toContain('No logo is set');
    expect(container.textContent).toContain('Upload logo');
    expect(container.textContent).not.toContain('Remove logo');
  });

  it('renders the active logo image with brand alt text when set', () => {
    const container = renderSection({ logoUrl: 'https://media.example.test/tenant/t1/logo/a1' });

    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toBe('https://media.example.test/tenant/t1/logo/a1');
    expect(img?.getAttribute('alt')).toBe('Mekina Parts logo');
    expect(container.textContent).toContain('Replace logo');
    expect(container.textContent).toContain('Remove logo');
  });

  it('hides management actions for actors without act permission', () => {
    const container = renderSection({ logoUrl: null, canAct: false });

    const buttons = Array.from(container.querySelectorAll('button')).map((b) => b.textContent);
    expect(buttons).not.toContain('Upload logo');
    expect(buttons).not.toContain('Replace logo');
  });

  it('keeps the upload confirmation disabled until a file and reason exist', async () => {
    const container = renderSection({ logoUrl: null });

    const uploadButton = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'Upload logo',
    );
    expect(uploadButton).toBeTruthy();
    await act(async () => {
      uploadButton!.click();
    });

    const confirm = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'Confirm upload',
    ) as HTMLButtonElement | undefined;
    expect(confirm).toBeTruthy();
    expect(confirm!.disabled).toBe(true);

    // A reason alone is not enough; the file is still missing.
    const reasonInput = container.querySelector('#logo-reason') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        'value',
      )!.set!;
      setter.call(reasonInput, 'brand refresh');
      reasonInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(confirm!.disabled).toBe(true);
    expect(uploadMock).not.toHaveBeenCalled();
  });

  it('requires a reason before removal can be confirmed', async () => {
    const container = renderSection({ logoUrl: 'https://media.example.test/x' });

    const removeButton = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'Remove logo',
    );
    await act(async () => {
      removeButton!.click();
    });

    const confirm = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'Confirm removal',
    ) as HTMLButtonElement | undefined;
    expect(confirm).toBeTruthy();
    expect(confirm!.disabled).toBe(true);
    expect(removeMock).not.toHaveBeenCalled();
  });
});
