import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ADMIN_DEV_PREVIEW_ACCESS_TOKEN, isAdminAuthPreviewEnabled } from './dev-preview-auth';
import { resolvePlatformAuth } from './resolve-platform-auth';
import { clearStoredAuthTokens, getStoredAccessToken } from './session-storage';

vi.mock('./session-storage', () => ({
  getStoredAccessToken: vi.fn(),
  clearStoredAuthTokens: vi.fn(),
}));

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

describe('resolvePlatformAuth', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.unstubAllEnvs();
  });

  it('does not call the API when no access token exists', async () => {
    vi.mocked(getStoredAccessToken).mockReturnValue(null);

    await expect(resolvePlatformAuth()).resolves.toEqual({ status: 'unauthenticated' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('uses the explicit mock platform identity for the development preview sentinel without transport', async () => {
    vi.mocked(getStoredAccessToken).mockReturnValue(ADMIN_DEV_PREVIEW_ACCESS_TOKEN);

    const result = await resolvePlatformAuth();

    expect(result).toMatchObject({
      status: 'authenticated',
      user: {
        identityId: 'dev-preview-platform-identity',
        accountId: 'dev-preview-platform-account',
        scope: 'platform',
        roles: ['dev-preview-platform-admin'],
      },
    });
    if (result.status !== 'authenticated') throw new Error('expected preview authentication');
    expect(result.user.permissions).toContain('view:dashboard');
    expect(result.user.permissions).toContain('view:system-health');
    expect(result.user.permissions).toContain('act:tenants');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('makes the preview capability unavailable outside development mode', () => {
    vi.stubEnv('DEV', false);

    expect(isAdminAuthPreviewEnabled()).toBe(false);
  });

  it('clears invalid tokens on unauthorized validation', async () => {
    vi.mocked(getStoredAccessToken).mockReturnValue('token-1');
    fetchMock.mockResolvedValue(new Response('unauthorized', { status: 401 }));

    await expect(resolvePlatformAuth()).resolves.toEqual({ status: 'unauthenticated' });
    expect(clearStoredAuthTokens).toHaveBeenCalledTimes(1);
  });

  it('maps the current backend validation shape to an authenticated platform user', async () => {
    vi.mocked(getStoredAccessToken).mockReturnValue('token-1');
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          valid: true,
          user: {
            identityId: 'identity-1',
            accountId: 'account-1',
            scope: 'platform',
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    const result = await resolvePlatformAuth();

    expect(result).toMatchObject({
      status: 'authenticated',
      user: {
        identityId: 'identity-1',
        accountId: 'account-1',
        scope: 'platform',
        roles: [],
        permissions: [],
      },
    });
  });

  it('treats an explicitly invalid validation response as unauthenticated', async () => {
    vi.mocked(getStoredAccessToken).mockReturnValue('token-1');
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ valid: false }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    await expect(resolvePlatformAuth()).resolves.toEqual({ status: 'unauthenticated' });
    expect(clearStoredAuthTokens).toHaveBeenCalledTimes(1);
  });

  it('fails closed when the validation response shape is unknown', async () => {
    vi.mocked(getStoredAccessToken).mockReturnValue('token-1');
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ unexpected: true }), {
        status: 200,
        headers: { 'content-type': 'application/json', 'x-correlation-id': 'corr-1' },
      }),
    );

    await expect(resolvePlatformAuth()).resolves.toEqual({
      status: 'unavailable',
      reason: 'auth-validation-contract-mismatch',
      correlationId: 'corr-1',
    });
  });
});
