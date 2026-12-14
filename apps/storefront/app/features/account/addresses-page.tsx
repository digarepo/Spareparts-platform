import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { LoaderCircle, MapPin, Plus } from 'lucide-react';

import { Badge } from '@spareparts/ui/components/ui/badge';
import { Button } from '@spareparts/ui/components/ui/button';
import type { CustomerAddress } from '@spareparts/contracts/customer';

import { ApiError, ContractValidationError } from '../../lib/api';
import { useCustomer } from '../../lib/auth/customer-context';
import {
  archiveCustomerAddress,
  fetchCustomerAddresses,
  setCustomerDefaultAddress,
} from '../../lib/customer/customer-client';
import { queryKeys } from '../../lib/query';
import { AppErrorState } from '../../shared/components/app-error-state';
import { ROUTES } from '../../shell/nav';
import { AccountAccessState } from './components/account-access-state';
import { CustomerAddressForm } from './components/customer-address-form';

function actionErrorMessage(error: unknown, action: 'archive' | 'default'): string {
  if (error instanceof ApiError) {
    if (error.code === 'NETWORK_ERROR') {
      return 'We could not connect. Check your connection and try again.';
    }
    if (error.isNotFound) return 'This saved address is no longer available. Refresh the list.';
    if (error.isRateLimited) return 'Too many attempts. Wait a moment and try again.';
  }
  if (error instanceof ContractValidationError) {
    return 'The address response could not be read. Try again.';
  }
  return action === 'archive'
    ? 'We could not archive the address right now. Try again.'
    : 'We could not change the default address right now. Try again.';
}

function optionalLine(parts: Array<string | null>): string {
  return parts.filter((part): part is string => Boolean(part)).join(', ');
}

function AddressCard({
  accountId,
  address,
  editing,
  onEdit,
}: {
  accountId: string;
  address: CustomerAddress;
  editing: boolean;
  onEdit: () => void;
}) {
  const queryClient = useQueryClient();
  const [confirmingArchive, setConfirmingArchive] = useState(false);
  const archiveMutation = useMutation({
    mutationFn: () => archiveCustomerAddress(address.id),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.customerAddresses(accountId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.customerProfile(accountId) }),
      ]);
      setConfirmingArchive(false);
    },
  });
  const defaultMutation = useMutation({
    mutationFn: () => setCustomerDefaultAddress(address.id),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.customerAddresses(accountId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.customerProfile(accountId) }),
      ]);
    },
  });
  const pending = archiveMutation.isPending || defaultMutation.isPending;

  return (
    <li className="rounded-xl border border-border bg-card p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
            <MapPin className="size-4" aria-hidden />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-foreground">{address.label}</h2>
              {address.isDefault ? <Badge variant="success">Default</Badge> : null}
            </div>
            <p className="mt-1 text-sm text-foreground">{address.recipientName}</p>
            <p className="text-sm text-muted-foreground">{address.recipientPhone}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {address.street},{' '}
              {optionalLine([address.subCity, address.woreda, address.city, address.state])}
            </p>
            {address.deliveryNotes ? (
              <p className="mt-1 text-xs text-muted-foreground">Notes: {address.deliveryNotes}</p>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap gap-2 sm:justify-end">
          {!address.isDefault ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pending || editing}
              aria-busy={defaultMutation.isPending}
              onClick={() => void defaultMutation.mutateAsync().catch(() => undefined)}
              className="text-sm min-h-11 sm:min-h-9"
            >
              {defaultMutation.isPending ? (
                <LoaderCircle aria-hidden className="animate-spin motion-reduce:animate-none" />
              ) : null}
              Set as default
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pending || editing}
            onClick={onEdit}
            className="text-sm min-h-11 sm:min-h-9"
          >
            Edit
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pending || editing}
            onClick={() => setConfirmingArchive((current) => !current)}
            className="text-sm min-h-11 sm:min-h-9"
          >
            Archive
          </Button>
        </div>
      </div>

      {confirmingArchive ? (
        <div className="mt-4 rounded-lg border border-warning/50 bg-warning/10 p-3">
          <p className="text-sm text-foreground">
            Archive {address.label}? It will no longer be available for checkout.
            {address.isDefault ? ' Your default address will be cleared.' : ''} Existing orders keep
            their original delivery details.
          </p>
          <div className="mt-3 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={archiveMutation.isPending}
              onClick={() => setConfirmingArchive(false)}
              className="text-sm min-h-11 sm:min-h-9"
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={archiveMutation.isPending}
              aria-busy={archiveMutation.isPending}
              onClick={() => void archiveMutation.mutateAsync().catch(() => undefined)}
              className="text-sm min-h-11 sm:min-h-9"
            >
              {archiveMutation.isPending ? (
                <LoaderCircle aria-hidden className="animate-spin motion-reduce:animate-none" />
              ) : null}
              Confirm archive
            </Button>
          </div>
        </div>
      ) : null}

      {archiveMutation.error || defaultMutation.error ? (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {archiveMutation.error
            ? actionErrorMessage(archiveMutation.error, 'archive')
            : actionErrorMessage(defaultMutation.error, 'default')}
        </p>
      ) : null}
    </li>
  );
}

/** Customer saved-address self-service surface. */
export function AddressesPage() {
  const { status, isAuthenticated, session } = useCustomer();
  const accountId = session?.accountId ?? 'me';
  const [editor, setEditor] = useState<
    { mode: 'new' } | { mode: 'edit'; addressId: string } | null
  >(null);
  const query = useQuery({
    queryKey: queryKeys.customerAddresses(accountId),
    enabled: isAuthenticated,
    queryFn: ({ signal }) => fetchCustomerAddresses(signal),
  });

  if (!isAuthenticated) {
    return (
      <AccountAccessState
        status={status}
        next={ROUTES.addresses}
        title="Sign in to manage addresses"
        body="Saved delivery addresses are tied to your customer account."
      />
    );
  }

  if (query.isError) {
    return (
      <AppErrorState
        error={query.error}
        title="Addresses unavailable"
        onRetry={() => void query.refetch()}
      />
    );
  }

  const addresses = query.data?.addresses ?? [];
  const editingAddress =
    editor?.mode === 'edit'
      ? (addresses.find((address) => address.id === editor.addressId) ?? null)
      : null;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">Addresses</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Save delivery addresses for faster checkout. Setting a default is always an explicit
            choice, and editing an address never changes existing orders.
          </p>
        </div>
        {!editor && !query.isPending ? (
          <Button
            type="button"
            onClick={() => setEditor({ mode: 'new' })}
            className="min-h-11 w-full sm:min-h-10 sm:w-fit"
          >
            <Plus aria-hidden />
            Add address
          </Button>
        ) : null}
      </div>

      {query.isPending ? (
        <p className="text-sm text-muted-foreground">Loading addresses...</p>
      ) : null}

      {editor?.mode === 'new' ? (
        <section aria-labelledby="new-address-heading" className="flex flex-col gap-2">
          <h2 id="new-address-heading" className="text-base font-semibold text-foreground">
            Add address
          </h2>
          <CustomerAddressForm
            accountId={accountId}
            address={null}
            onCancel={() => setEditor(null)}
            onSaved={() => setEditor(null)}
          />
        </section>
      ) : null}

      {!query.isPending && addresses.length === 0 && !editor ? (
        <div className="rounded-xl border border-dashed border-border px-6 py-10 text-center">
          <p className="text-sm text-muted-foreground">No saved addresses yet.</p>
          <Button
            type="button"
            variant="outline"
            className="mt-4 min-h-11 sm:min-h-10"
            onClick={() => setEditor({ mode: 'new' })}
          >
            Add your first address
          </Button>
        </div>
      ) : null}

      {addresses.length > 0 ? (
        <ul className="flex flex-col gap-3" aria-label="Saved addresses">
          {addresses.map((address) =>
            editor?.mode === 'edit' && editor.addressId === address.id && editingAddress ? (
              <li key={address.id} className="list-none">
                <section
                  aria-labelledby={`edit-address-${address.id}`}
                  className="flex flex-col gap-2"
                >
                  <h2
                    id={`edit-address-${address.id}`}
                    className="text-base font-semibold text-foreground"
                  >
                    Edit {address.label}
                  </h2>
                  <CustomerAddressForm
                    accountId={accountId}
                    address={editingAddress}
                    onCancel={() => setEditor(null)}
                    onSaved={() => setEditor(null)}
                  />
                </section>
              </li>
            ) : (
              <AddressCard
                key={address.id}
                accountId={accountId}
                address={address}
                editing={editor !== null}
                onEdit={() => setEditor({ mode: 'edit', addressId: address.id })}
              />
            ),
          )}
        </ul>
      ) : null}

      <Button asChild variant="outline" className="w-fit min-h-11 sm:min-h-10">
        <Link to={ROUTES.account}>Back to account</Link>
      </Button>
    </div>
  );
}
