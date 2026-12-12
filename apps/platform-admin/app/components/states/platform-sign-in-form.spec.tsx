// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlatformSignInForm } from './platform-sign-in-form';
import { PlatformAuthContext } from '../../lib/auth/platform-auth-context';
import { apiClient } from '../../lib/api';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;

afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

async function renderForm() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      <PlatformAuthContext.Provider
        value={{
          state: { status: 'unauthenticated' },
          refreshAuth: vi.fn(),
          clearLocalSession: vi.fn(),
        }}
      >
        <PlatformSignInForm />
      </PlatformAuthContext.Provider>,
    ),
  );
  return container;
}

async function fill(container: HTMLElement, name: string, value: string) {
  const input = container.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function submit(container: HTMLElement) {
  await act(async () => {
    container
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}

describe('platform sign-in form', () => {
  it('keeps the submit action name accessible outside the pending live region', async () => {
    const container = await renderForm();
    const submitButton = container.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(submitButton.textContent).toContain('Sign in');
    expect(submitButton.querySelector('[role="status"]')).toBeNull();
  });

  it('uses accessible Zod errors instead of native validation and focuses the first invalid input', async () => {
    const post = vi.spyOn(apiClient, 'post');
    const container = await renderForm();
    await submit(container);
    expect(container.querySelector('form')!.noValidate).toBe(true);
    expect(container.querySelectorAll('input[aria-invalid="true"]')).toHaveLength(2);
    expect(container.textContent).toContain('Enter a valid email address.');
    expect(container.textContent).toContain('Enter your password.');
    expect(document.activeElement).toBe(container.querySelector('input[name="email"]'));
    expect(post).not.toHaveBeenCalled();
    await fill(container, 'email', 'admin@example.com');
    expect(container.querySelector('input[name="email"]')!.getAttribute('aria-invalid')).toBe(
      'false',
    );
  });

  it('toggles password visibility without submitting or losing its value', async () => {
    const container = await renderForm();
    await fill(container, 'password', 'secret');
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[aria-label="Show password"]')!.click();
    });
    expect(container.querySelector<HTMLInputElement>('[name="password"]')!.type).toBe('text');
    expect(container.querySelector<HTMLInputElement>('[name="password"]')!.value).toBe('secret');
    expect(
      container.querySelector('[aria-label="Hide password"]')!.getAttribute('aria-pressed'),
    ).toBe('true');
  });

  it('normalizes email, preserves password, and displays pending feedback until the request finishes', async () => {
    let reject!: (error: Error) => void;
    const post = vi.spyOn(apiClient, 'post').mockImplementation(
      () =>
        new Promise((_, fail) => {
          reject = fail;
        }),
    );
    const container = await renderForm();
    await fill(container, 'email', ' Admin@Example.com ');
    await fill(container, 'password', ' secret ');
    await submit(container);
    expect(post).toHaveBeenCalledWith(
      '/auth/login',
      { email: 'admin@example.com', password: ' secret ', scopeCode: 'platform' },
      expect.anything(),
    );
    expect(container.querySelector<HTMLButtonElement>('[type="submit"]')!.disabled).toBe(true);
    expect(container.querySelector('[type="submit"]')!.getAttribute('aria-busy')).toBe('true');
    expect(container.textContent).toContain('Signing in…');
    await submit(container);
    expect(post).toHaveBeenCalledTimes(1);
    await act(async () => reject(new Error('offline')));
    expect(container.querySelector<HTMLButtonElement>('[type="submit"]')!.disabled).toBe(false);
    expect(container.textContent).toContain('Sign-in failed. Try again.');
  });
});
