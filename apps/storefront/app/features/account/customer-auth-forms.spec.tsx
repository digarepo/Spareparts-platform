// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, useEffect, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CookieAuthResponse } from '@spareparts/contracts/iam';

import { CustomerProvider, useCustomer } from '../../lib/auth/customer-context';
import { clearCustomerSessionState } from '../../lib/auth/session-storage';
import { CustomerEmailVerificationNotice } from './components/customer-email-verification-notice';
import { CustomerForgotPasswordForm } from './components/customer-forgot-password-form';
import { CustomerSignInForm } from './components/customer-sign-in-form';
import { CustomerSignUpForm } from './components/customer-sign-up-form';
import { CustomerVerifyEmailForm } from './components/customer-verify-email-form';

const identityId = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const accountId = '01ARZ3NDEKTSV4RRFFQ69G5FAX';
const sessionId = '01ARZ3NDEKTSV4RRFFQ69G5FAY';

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function authResponse(): CookieAuthResponse {
  return {
    credentialTransport: 'cookie',
    tokenType: 'Bearer',
    expiresIn: 900,
    refreshExpires: 604800,
    accessTokenExpiresAt: Date.now() + 900_000,
    csrfToken: `csrf-${'c'.repeat(40)}`,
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

function VerificationNoticeHarness() {
  const { status, isAuthenticated, signUp } = useCustomer();
  const started = useRef(false);

  useEffect(() => {
    if (status !== 'unauthenticated' || started.current) return;
    started.current = true;
    void signUp('buyer@example.com', 'password-123');
  }, [status, signUp]);

  return isAuthenticated ? <CustomerEmailVerificationNotice /> : <p>Preparing account</p>;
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
    document.cookie.split(';').forEach((entry) => {
      const name = entry.split('=')[0]?.trim();
      if (!name) return;
      document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
      document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; Secure`;
    });
    clearCustomerSessionState();
  });

  afterEach(async () => {
    if (root) await act(async () => root.unmount());
    container?.remove();
    queryClient?.clear();
    vi.unstubAllGlobals();
    clearCustomerSessionState();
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

  it('completes email verification with the link token through the pre-auth endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { verified: true }));
    vi.stubGlobal('fetch', fetchMock);
    await render(<CustomerVerifyEmailForm token="verification-token" />);

    await click(container, 'Verify email');
    await act(async () => Promise.resolve());

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      'http://localhost:3000/auth/email/verification/confirm',
    );
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(JSON.parse(String(init.body))).toEqual({ token: 'verification-token' });
    expect(container.textContent).toContain('Email verified');
    expect(container.textContent).toContain('account recovery and order notices');
  });

  it('shows pending verification in the account area and resends with the customer credential', async () => {
    const registered = authResponse();
    registered.user.emailVerified = false;
    const fetchMock = vi.fn().mockImplementation((url) => {
      const path = String(url);
      if (path.endsWith('/auth/register')) {
        return Promise.resolve(jsonResponse(201, registered));
      }
      if (path.endsWith('/auth/email/verification/resend')) {
        return Promise.resolve(jsonResponse(202, { accepted: true, emailVerified: false }));
      }
      return Promise.reject(new Error(`Unexpected fetch: ${path}`));
    });
    vi.stubGlobal('fetch', fetchMock);
    await render(<VerificationNoticeHarness />);

    for (let index = 0; index < 4; index += 1) {
      await act(async () => Promise.resolve());
    }
    expect(container.textContent).toContain('Verify your email');
    expect(container.textContent).toContain('Pending');

    await click(container, 'Resend verification email');
    await act(async () => Promise.resolve());

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe(
      'http://localhost:3000/auth/email/verification/resend',
    );
    const init = fetchMock.mock.calls[1]?.[1] as RequestInit;
    // Cookie transport: the customer credential rides in HttpOnly cookies,
    // never in a JavaScript-readable Authorization header.
    expect(init.credentials).toBe('include');
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
    expect(container.textContent).toContain('A new verification link was sent');
  });

  it('validates sign-up fields accessibly before calling the API', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await render(<CustomerSignUpForm next="/account" />);

    input(container, 'Full name', 'Aster Bekele');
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

    input(container, 'Full name', 'Aster Bekele');
    input(container, 'Email', '  New@Example.COM  ');
    input(container, 'Phone (optional)', '0922334455');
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
      credentialTransport: 'cookie',
      displayName: 'Aster Bekele',
      phone: '+251922334455',
    });
    // Cookie transport: no token is ever persisted in JavaScript-readable storage.
    expect(window.sessionStorage.getItem('sf.refreshToken')).toBeNull();
    expect(window.sessionStorage.getItem('sf.accessToken')).toBeNull();
    expect(window.localStorage.getItem('sf.refreshToken')).toBeNull();
    expect(window.localStorage.getItem('sf.accessToken')).toBeNull();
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
