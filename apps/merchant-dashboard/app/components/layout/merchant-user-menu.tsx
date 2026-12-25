/**
 * Renders the authenticated staff user menu in the merchant-dashboard shell header.
 *
 * @remarks
 * Sign out revokes the server session via `/auth/logout` (best effort — a failed
 * call never traps the session) and then clears the local session, returning the
 * user to the sign-in route. The trigger and content follow shell sizing: a
 * compact avatar affordance opening a content-width popover sized to the
 * account summary, not to the trigger.
 */

import { useState } from 'react';
import { z } from 'zod';
import { Link, useNavigate } from 'react-router';
import { LogOut, Settings2, UserRound } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@spareparts/ui/components/ui/dropdown-menu';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { apiClient } from '../../lib/api';
import { currentBrowserPushEndpoint, unsubscribeBrowserPush } from '../../lib/push';
import { getStoredRefreshToken } from '../../lib/auth/session-storage';
import { useMerchantAuth } from '../../lib/auth/merchant-auth-context';
import { MerchantButton } from '../page/merchant-button';

/**
 * The menu is also rendered in spec contexts without the app's query provider,
 * so it carries a dedicated lazily-created client rather than depending on an
 * ancestor provider.
 */
let menuQueryClient: QueryClient | undefined;
function getMenuQueryClient(): QueryClient {
  menuQueryClient ??= new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
  return menuQueryClient;
}

/** Self-contained wrapper providing the profile query client. */
export function MerchantUserMenu() {
  return (
    <QueryClientProvider client={getMenuQueryClient()}>
      <MerchantUserMenuInner />
    </QueryClientProvider>
  );
}

function initialsFrom(value: string): string {
  const parts = value.trim().split(/\s+/).filter(Boolean);
  const initials = parts.slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '');
  return initials.join('') || 'S';
}

/** "First L." style label; falls back to a generic staff label. */
function shortName(
  firstName: string | null | undefined,
  lastName: string | null | undefined,
): string {
  const first = firstName?.trim();
  const lastInitial = lastName?.trim()[0]?.toUpperCase();
  if (first && lastInitial) return `${first} ${lastInitial}.`;
  return first || 'Platform staff';
}

/**
 * Renders the account menu with a real sign-out action.
 *
 * @returns The shell header user menu, or nothing when unauthenticated.
 */
function MerchantUserMenuInner() {
  const { state, clearLocalSession } = useMerchantAuth();
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);
  const authenticated = state.status === 'authenticated';
  const profileQuery = useQuery({
    queryKey: ['merchant-shell-profile'],
    enabled: authenticated,
    queryFn: async () => {
      const { TenantProfileResponseSchema } = await import('@spareparts/contracts/tenant');
      return apiClient.get('/tenant/profile', {
        schema: TenantProfileResponseSchema,
        auth: 'required',
      });
    },
    staleTime: 60_000,
    retry: false,
  });
  if (!authenticated) return null;
  const { user } = state;
  const primaryRole = user.roles[0]?.replace(/^tenant_/, '').replace(/_/g, ' ') ?? 'staff';
  const profile = profileQuery.data?.profile;
  const displayName = profile?.displayName ?? `Store ${primaryRole}`;

  const signOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      // Best-effort push disentanglement for shared devices: remove the
      // server-side row matching this browser's subscription slot, then
      // release the browser subscription so the next account never inherits
      // alerts addressed to this one. Failures never block sign-out.
      try {
        const endpoint = await currentBrowserPushEndpoint();
        if (endpoint) {
          await apiClient.post(
            '/tenant/push-subscriptions/unsubscribe',
            { endpoint },
            { auth: 'required', schema: z.object({ deleted: z.boolean() }) },
          );
        }
        await unsubscribeBrowserPush();
      } catch {
        // best effort only
      }
      const refreshToken = getStoredRefreshToken();
      if (refreshToken) {
        await apiClient.post(
          '/auth/logout',
          { refreshToken },
          { auth: 'required', schema: z.undefined() },
        );
      }
    } catch {
      // Best effort: local session is cleared regardless.
    } finally {
      setSigningOut(false);
      clearLocalSession();
      void navigate('/sign-in', { replace: true });
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <MerchantButton
          aria-label={`Account menu for ${displayName}`}
          className="rounded-full"
          type="button"
          variant="ghost"
          size="icon"
        >
          <span
            aria-hidden="true"
            className="flex size-7 items-center justify-center rounded-full bg-muted text-xs font-medium sm:size-6 sm:text-[0.6875rem]"
          >
            {initialsFrom(displayName)}
          </span>
        </MerchantButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 p-1.5" sideOffset={8}>
        <DropdownMenuLabel className="flex items-center gap-3 px-3 py-3">
          <span
            aria-hidden="true"
            className="flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold"
          >
            {initialsFrom(displayName)}
          </span>
          <span className="grid min-w-0 gap-0.5">
            <span className="truncate text-base font-medium">{displayName}</span>
            {user.roles.length ? (
              <span className="truncate text-sm text-muted-foreground">
                {user.roles[0]}
                {user.roles.length > 1 ? ` +${user.roles.length - 1}` : ''}
              </span>
            ) : null}
          </span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild className="px-3 py-2.5 text-sm">
          <Link to="/profile">
            <UserRound aria-hidden="true" />
            Profile
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild className="px-3 py-2.5 text-sm">
          <Link to="/settings">
            <Settings2 aria-hidden="true" />
            Settings
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="px-3 py-2.5 text-sm"
          disabled={signingOut}
          variant="destructive"
          onSelect={(event) => {
            event.preventDefault();
            void signOut();
          }}
        >
          <LogOut aria-hidden="true" />
          {signingOut ? 'Signing out…' : 'Sign out'}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
