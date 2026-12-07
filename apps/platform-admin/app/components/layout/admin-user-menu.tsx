/**
 * Renders the authenticated staff user menu in the platform-admin shell header.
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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiClient } from '../../lib/api';
import { getStoredRefreshToken } from '../../lib/auth/session-storage';
import { usePlatformAuth } from '../../lib/auth/platform-auth-context';
import { PROFILE_VIEW_PERMISSION, useAdminProfileQuery } from '../../lib/profile';
import { ADMIN_QUERY_STALE_TIME } from '../../lib/query/query-client';
import { AdminButton } from '../page/admin-button';

/**
 * The menu is also rendered in spec contexts without the app's query provider,
 * so it carries a dedicated lazily-created client rather than depending on an
 * ancestor provider.
 */
let menuQueryClient: QueryClient | undefined;
function getMenuQueryClient(): QueryClient {
  menuQueryClient ??= new QueryClient({
    defaultOptions: {
      queries: { staleTime: ADMIN_QUERY_STALE_TIME.profile, retry: false },
    },
  });
  return menuQueryClient;
}

/** Self-contained wrapper providing the profile query client. */
export function AdminUserMenu() {
  return (
    <QueryClientProvider client={getMenuQueryClient()}>
      <AdminUserMenuInner />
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
function AdminUserMenuInner() {
  const { state, clearLocalSession } = usePlatformAuth();
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);
  const canViewProfile =
    state.status === 'authenticated' && state.user.permissions.includes(PROFILE_VIEW_PERMISSION);
  const profileQuery = useAdminProfileQuery(canViewProfile);

  if (state.status !== 'authenticated') return null;
  const { user } = state;
  const profile = profileQuery.data?.profile;
  const displayName = profile ? shortName(profile.firstName, profile.lastName) : 'Platform staff';

  const signOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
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
        <AdminButton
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
        </AdminButton>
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
