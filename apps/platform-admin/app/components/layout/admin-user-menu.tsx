/**
 * Renders the authenticated staff user menu in the platform-admin shell header.
 *
 * @remarks
 * Sign out revokes the server session via `/auth/logout` (best effort — a failed
 * call never traps the session) and then clears the local session, returning the
 * user to the sign-in route.
 */

import { useState } from 'react';
import { z } from 'zod';
import { Link, useNavigate } from 'react-router';
import { LogOut, UserRound } from 'lucide-react';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@spareparts/ui';
import { apiClient } from '../../lib/api';
import { getStoredRefreshToken } from '../../lib/auth/session-storage';
import { usePlatformAuth } from '../../lib/auth/platform-auth-context';

/**
 * Renders the account menu with a real sign-out action.
 *
 * @returns The shell header user menu, or nothing when unauthenticated.
 */
export function AdminUserMenu() {
  const { state, clearLocalSession } = usePlatformAuth();
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);

  if (state.status !== 'authenticated') return null;
  const { user } = state;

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
      navigate('/sign-in', { replace: true });
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          aria-label="Account menu"
          className="size-11 sm:size-8"
          type="button"
          variant="ghost"
          size="icon"
        >
          <UserRound aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel>
          <span className="block text-xs font-medium">Platform staff</span>
          <span className="mt-0.5 block truncate font-mono text-[0.6875rem] text-muted-foreground">
            {user.accountId}
          </span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/profile">Profile</Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to="/settings">Settings</Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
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
