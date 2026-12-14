// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  authState: {
    status: 'unauthenticated' as 'loading' | 'authenticated' | 'unauthenticated' | 'unavailable',
    isAuthenticated: false,
    session: null as {
      identityId: string;
      accountId: string;
      accessTokenExpiresAtMs: number | null;
      emailVerified?: boolean;
      label?: string;
    } | null,
    signUp: vi.fn(),
  },
}));

vi.mock('../../lib/auth/customer-context', () => ({
  useCustomer: () => mocks.authState,
}));

import { storeGuestCheckoutContinuity } from '../../lib/customer/guest-order-continuity';
import { PostCheckoutAccountPanel } from './components/post-checkout-account';

async function flush(times = 4) {
  for (let index = 0; index < times; index += 1) {
    await act(async () => {
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

function input(container: HTMLElement, idFragment: string, value: string) {
  const element = [...container.querySelectorAll<HTMLInputElement>('input')].find((candidate) =>
    candidate.id.includes(idFragment),
  );
  expect(element, `input ${idFragment}`).toBeTruthy();
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(element, value);
  element!.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('post-checkout account creation panel', () => {
  let container: HTMLDivElement;
  let root: Root;

  function render() {
    act(() => {
      root.render(
        <MemoryRouter>
          <PostCheckoutAccountPanel />
        </MemoryRouter>,
      );
    });
  }

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    window.localStorage.clear();
    window.sessionStorage.clear();
    vi.clearAllMocks();
    mocks.authState.status = 'unauthenticated';
    mocks.authState.isAuthenticated = false;
    mocks.authState.session = null;
    mocks.authState.signUp.mockResolvedValue(undefined);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('renders nothing when no guest checkout happened on this browser tab', () => {
    render();
    expect(container.textContent).toBe('');
  });

  it('offers optional account creation with the checkout email pre-filled and honest copy', () => {
    storeGuestCheckoutContinuity('Buyer@Example.com', ['order-1']);
    render();

    const emailInput = [...container.querySelectorAll<HTMLInputElement>('input')].find(
      (candidate) => candidate.type === 'email',
    );
    expect(emailInput?.value).toBe('Buyer@Example.com');

    const text = container.textContent ?? '';
    // Truthful framing: optional, order already placed, linking is a
    // verification-gated future possibility rather than a done deal.
    expect(text).toMatch(/already placed either way/i);
    expect(text).toMatch(/can be added to your account/i);
    expect(text).not.toMatch(/has been added to your account/i);
    expect(text).not.toMatch(/order was transferred/i);

    const form = container.querySelector('form');
    expect(form?.noValidate).toBe(true);
  });

  it('renders nothing for an authenticated customer with a verified email', () => {
    storeGuestCheckoutContinuity('buyer@example.com', ['order-1']);
    mocks.authState.status = 'authenticated';
    mocks.authState.isAuthenticated = true;
    mocks.authState.session = {
      identityId: 'id-1',
      accountId: 'acc-1',
      accessTokenExpiresAtMs: null,
      emailVerified: true,
    };
    render();
    expect(container.textContent).toBe('');
  });

  it('explains the verification requirement to an authenticated unverified customer', () => {
    storeGuestCheckoutContinuity('buyer@example.com', ['order-1']);
    mocks.authState.status = 'authenticated';
    mocks.authState.isAuthenticated = true;
    mocks.authState.session = {
      identityId: 'id-1',
      accountId: 'acc-1',
      accessTokenExpiresAtMs: null,
      emailVerified: false,
      label: 'buyer@example.com',
    };
    render();

    const text = container.textContent ?? '';
    expect(text).toMatch(/verify your email next/i);
    expect(text).toMatch(/can be added to your account/i);
    expect(container.querySelector('form')).toBeNull();
  });

  it('warns when the account email differs from the checkout contact email', () => {
    storeGuestCheckoutContinuity('buyer@example.com', ['order-1']);
    render();

    act(() => {
      input(container, 'email', 'other@example.com');
    });

    expect(container.textContent).toMatch(/used buyer@example\.com at checkout/i);
  });

  it('validates accessibly and focuses the first invalid field without native validation', async () => {
    storeGuestCheckoutContinuity('buyer@example.com', ['order-1']);
    render();

    const form = container.querySelector('form')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();

    const alerts = [...container.querySelectorAll('[role="alert"]')].map((el) => el.textContent);
    expect(alerts.some((message) => message?.includes('at least 8 characters'))).toBe(true);

    const passwordInput = [...container.querySelectorAll<HTMLInputElement>('input')].find(
      (candidate) => candidate.type === 'password',
    );
    expect(passwordInput?.getAttribute('aria-invalid')).toBe('true');
    expect(passwordInput?.getAttribute('aria-describedby')).toContain('password-error');
    expect(mocks.authState.signUp).not.toHaveBeenCalled();
  });

  it('creates the account through the existing sign-up primitive and then explains verification', async () => {
    storeGuestCheckoutContinuity('buyer@example.com', ['order-1']);
    render();

    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    const passwordInputs = [...container.querySelectorAll<HTMLInputElement>('input')].filter(
      (candidate) => candidate.type === 'password',
    );
    expect(passwordInputs.length).toBe(2);
    act(() => {
      for (const element of passwordInputs) {
        setter?.call(element, 'correct horse battery');
        element.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });

    const form = container.querySelector('form')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();

    expect(mocks.authState.signUp).toHaveBeenCalledTimes(1);
    expect(mocks.authState.signUp).toHaveBeenCalledWith(
      'buyer@example.com',
      'correct horse battery',
    );
    expect(container.textContent).toMatch(/verify your email next/i);
  });

  it('keeps the order safe in copy when account creation fails', async () => {
    storeGuestCheckoutContinuity('buyer@example.com', ['order-1']);
    mocks.authState.signUp.mockRejectedValue(new Error('server exploded'));
    render();

    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    const inputs = [...container.querySelectorAll<HTMLInputElement>('input')].filter(
      (candidate) => candidate.type === 'password',
    );
    act(() => {
      for (const element of inputs) {
        setter?.call(element, 'correct horse battery');
        element.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });

    const form = container.querySelector('form')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();

    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toMatch(/order is already placed and safe/i);
  });
});
