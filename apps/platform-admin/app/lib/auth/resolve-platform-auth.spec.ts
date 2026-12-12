import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ADMIN_DEV_PREVIEW_ACCESS_TOKEN, isAdminAuthPreviewEnabled } from './dev-preview-auth';
import { resolvePlatformAuth } from './resolve-platform-auth';
import {
  clearStoredAuthTokens,
  getStoredAccessToken,
  getStoredRefreshToken,
  storeAuthTokens,
} from './session-storage';

vi.mock('./session-storage', () => ({
  getStoredAccessToken: vi.fn(),
  getStoredRefreshToken: vi.fn(),
  storeAuthTokens: vi.fn(),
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

  it('clears invalid tokens on unauthorized validation when no refresh token exists', async () => {
    vi.mocked(getStoredAccessToken).mockReturnValue('token-1');
    vi.mocked(getStoredRefreshToken).mockReturnValue(null);
    fetchMock.mockResolvedValue(new Response('unauthorized', { status: 401 }));

    await expect(resolvePlatformAuth()).resolves.toEqual({ status: 'unauthenticated' });
    expect(clearStoredAuthTokens).toHaveBeenCalledTimes(1);
  });

  it('refreshes an expired access token before resolving the authenticated user', async () => {
    vi.mocked(getStoredAccessToken).mockReturnValue('expired-access-token');
    vi.mocked(getStoredRefreshToken).mockReturnValue('stored-refresh-token');
    fetchMock
      .mockResolvedValueOnce(new Response('unauthorized', { status: 401 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            accessToken: 'new-access-token-with-valid-minimum-length',
            refreshToken: 'new-refresh-token-with-valid-minimum-length',
            tokenType: 'Bearer',
            expiresIn: 900,
            refreshExpires: 604800,
            user: {
              identityId: '01M8JBT2VXWYS94DC5EHV9112E',
              accountId: '01M8JBT2VY64A0HG40AY1SN3NF',
              sessionId: '01M8JBTY0QK04PQ2Z9Q03V0Z2F',
              scopeCode: 'platform',
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            valid: true,
            user: {
              identityId: 'identity-1',
              accountId: 'account-1',
              scope: 'platform',
              roles: ['platform_admin'],
              permissions: ['view:tenants'],
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );

    await expect(resolvePlatformAuth()).resolves.toEqual({
      status: 'authenticated',
      user: {
        identityId: 'identity-1',
        accountId: 'account-1',
        scope: 'platform',
        tenantId: undefined,
        roles: ['platform_admin'],
        permissions: ['view:tenants'],
        mustChangePassword: false,
        mustEnrollMfa: false,
        mustCompleteProfile: false,
      },
    });
    expect(storeAuthTokens).toHaveBeenCalledWith({
      accessToken: 'new-access-token-with-valid-minimum-length',
      refreshToken: 'new-refresh-token-with-valid-minimum-length',
    });
    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      'http://localhost:3000/auth/validate',
      'http://localhost:3000/auth/refresh',
      'http://localhost:3000/auth/validate',
    ]);
  });

  it('clears the local session when the stored refresh token is rejected', async () => {
    vi.mocked(getStoredAccessToken).mockReturnValue('expired-access-token');
    vi.mocked(getStoredRefreshToken).mockReturnValue('rejected-refresh-token');
    fetchMock
      .mockResolvedValueOnce(new Response('unauthorized', { status: 401 }))
      .mockResolvedValueOnce(new Response('unauthorized', { status: 401 }));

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
