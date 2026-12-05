// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AuthResponse } from '@spareparts/contracts/iam';

import { CustomerProvider } from '../../lib/auth/customer-context';
import { CustomerForgotPasswordForm } from './components/customer-forgot-password-form';
import { CustomerSignInForm } from './components/customer-sign-in-form';
import { CustomerSignUpForm } from './components/customer-sign-up-form';

const identityId = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const accountId = '01ARZ3NDEKTSV4RRFFQ69G5FAX';
const sessionId = '01ARZ3NDEKTSV4RRFFQ69G5FAY';

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function authResponse(): AuthResponse {
  return {
    accessToken: `access-${'a'.repeat(48)}`,
    refreshToken: `refresh-${'r'.repeat(48)}`,
    tokenType: 'Bearer',
    expiresIn: 900,
    refreshExpires: 604800,
    user: { identityId, accountId, sessionId, scopeCode: 'customer' },
  };
}

function input(container: HTMLElement, label: string, value: string) {
  const labelElement = [...container.querySelectorAll('label')].find(
    (candidate) => candidate.textContent === label,
  );
  const id = labelElement?.getAttribute('for');
  expect(id).toBeTruthy();
  const element = [...container.querySelectorAll('input')].find((candidate) => candidate.id === id);
  expect(element).toBeTruthy();
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(element, value);
  element!.dispatchEvent(new Event('input', { bubbles: true }));
}

async function click(container: HTMLElement, text: string) {
  const button = [...container.querySelectorAll('button')].find((candidate) =>
    candidate.textContent?.includes(text),
  );
  expect(button).toBeTruthy();
  await act(async () => button!.click());
}

describe('customer auth forms', () => {
  let container: HTMLDivElement;
  let root: Root;
  let queryClient: QueryClient;

  async function render(node: React.ReactNode) {
    queryClient = new QueryClient();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <CustomerProvider>
            <MemoryRouter>{node}</MemoryRouter>
          </CustomerProvider>
        </QueryClientProvider>,
      );
    });
  }

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    window.sessionStorage.clear();
    window.localStorage.clear();
  });

  afterEach(async () => {
    if (root) await act(async () => root.unmount());
    container?.remove();
    queryClient?.clear();
    vi.unstubAllGlobals();
  });

  it('requests a reset link with a normalized email and renders a non-enumerating acknowledgement', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(202, { accepted: true }));
    vi.stubGlobal('fetch', fetchMock);
    await render(<CustomerForgotPasswordForm />);

    input(container, 'Email', '  Buyer@Example.COM  ');
    await click(container, 'Send reset link');
    await act(async () => Promise.resolve());

    expect(fetchMock).toHaveBeenCalledOnce();
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(JSON.parse(String(init.body))).toEqual({ email: 'buyer@example.com' });
    expect(container.textContent).toContain('If an account exists for buyer@example.com');
    expect(container.textContent).toContain('expires in 1 hour');
  });

  it('validates sign-up fields accessibly before calling the API', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await render(<CustomerSignUpForm next="/account" />);

    input(container, 'Email', 'new@example.com');
    input(container, 'Password', 'password-123');
    input(container, 'Confirm password', 'different-123');
    await click(container, 'Create account');

    expect(container.textContent).toContain('Passwords do not match.');
    expect(fetchMock).not.toHaveBeenCalled();
    const confirm = [...container.querySelectorAll('label')]
      .find((candidate) => candidate.textContent === 'Confirm password')
      ?.getAttribute('for');
    const confirmInput = [...container.querySelectorAll('input')].find(
      (candidate) => candidate.id === confirm,
    );
    expect(confirmInput?.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(confirmInput);
  });

  it('creates the customer account with a normalized email and exact password', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(201, authResponse()));
    vi.stubGlobal('fetch', fetchMock);
    await render(<CustomerSignUpForm next="/account" />);

    input(container, 'Email', '  New@Example.COM  ');
    input(container, 'Password', 'password-123');
    input(container, 'Confirm password', 'password-123');
    await click(container, 'Create account');
    await act(async () => Promise.resolve());

    expect(fetchMock).toHaveBeenCalledOnce();
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(JSON.parse(String(init.body))).toEqual({
      email: 'new@example.com',
      password: 'password-123',
      scopeCode: 'customer',
    });
    expect(window.sessionStorage.getItem('sf.refreshToken')).toBeTruthy();
  });

  it('shows a generic sign-in credential failure without exposing backend details', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(401, {
        ok: false,
        error: { code: 'UNAUTHORIZED', message: 'No account found for this scope' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    await render(<CustomerSignInForm next="/account/orders" />);

    input(container, 'Email', 'buyer@example.com');
    input(container, 'Password', 'wrong-password');
    await click(container, 'Sign in');
    await act(async () => Promise.resolve());

    expect(container.textContent).toContain('The email or password is incorrect.');
    expect(container.textContent).not.toContain('No account found for this scope');
  });
});
