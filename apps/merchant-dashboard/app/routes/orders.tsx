import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Badge, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@spareparts/ui';
import { MerchantButton, MerchantLastRefreshed, MerchantPage, MerchantPageHeader, MerchantSection, CopyableId } from '../components/page';
import { getMerchantRouteMeta } from '../lib/navigation';
import { formatDateTime, formatMoney } from '../lib/format';
import { useMerchantOrdersQuery } from '../lib/orders';

export function meta() { return getMerchantRouteMeta('orders'); }

export default function OrdersRoute() {
  const [searchParams, setSearchParams] = useSearchParams();
  const page = Math.max(1, Number(searchParams.get('page') ?? '1') || 1);
  const status = searchParams.get('status') ?? undefined;
  const search = searchParams.get('q')?.trim() || undefined;
  const dateFrom = searchParams.get('from') ?? undefined;
  const dateTo = searchParams.get('to') ?? undefined;
  const query = useMerchantOrdersQuery({ page, pageSize: 20, status, search, dateFrom, dateTo });
  const [searchInput, setSearchInput] = useState(search ?? '');

  useEffect(() => {
    setSearchInput(search ?? '');
  }, [search]);
  const data = query.data;

  function update(key: string, value?: string) {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(key, value); else next.delete(key);
    next.delete('page');
    setSearchParams(next);
  }

  return <MerchantPage>
    <MerchantPageHeader title="Orders" description="Tenant-scoped orders, payment outcomes, and fulfillment state." metadata={<MerchantLastRefreshed refreshedAt={query.dataUpdatedAt} />} />
    <MerchantSection title="Order filters">
      <div className="flex flex-col gap-3 sm:flex-row">
        <form className="flex flex-col gap-3 sm:flex-row" onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); update('q', searchInput.trim() || undefined); }}>
          <Input aria-label="Search orders" placeholder="Search by order ID" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} />
          <MerchantButton type="submit">Search</MerchantButton>
        </form>
        <Select value={status ?? 'all'} onValueChange={(value) => update('status', value === 'all' ? undefined : value)}>
          <SelectTrigger aria-label="Filter by status"><SelectValue /></SelectTrigger>
          <SelectContent>{['all','pending','confirmed','in_progress','shipped','completed','cancelled','failed'].map((value) => <SelectItem key={value} value={value}>{value.replaceAll('_',' ')}</SelectItem>)}</SelectContent>
        </Select>
        <div className="flex flex-col gap-3 sm:flex-row">
          <label className="grid gap-1 text-xs font-medium">From
            <Input type="date" value={dateFrom?.slice(0, 10) ?? ''} onChange={(event) => update('from', event.target.value ? `${event.target.value}T00:00:00.000Z` : undefined)} />
          </label>
          <label className="grid gap-1 text-xs font-medium">To
            <Input type="date" value={dateTo?.slice(0, 10) ?? ''} onChange={(event) => update('to', event.target.value ? `${event.target.value}T23:59:59.999Z` : undefined)} />
          </label>
        </div>
      </div>
    </MerchantSection>
    <MerchantSection title="Orders">
      {query.isPending ? <p>Loading orders.</p> : null}
      {query.isError ? <p role="alert">Orders are unavailable. Unverified information is not shown.</p> : null}
      {data?.orders.length === 0 ? <p>No orders match the current filters.</p> : null}
      {data && data.orders.length > 0 ? <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b text-left"><th className="py-2">Order</th><th>Status</th><th>Created</th><th>Total</th><th>Payment</th><th>Fulfillment</th></tr></thead><tbody>
        {data.orders.map((order) => <tr key={order.id} className="border-b"><td className="py-2"><div className="flex min-w-0 items-center gap-2"><CopyableId value={order.id} label="Order ID" /><Link className="shrink-0 text-xs font-medium underline underline-offset-4" to={`/orders/${order.id}`}>View</Link></div></td><td><Badge>{order.status.replaceAll('_',' ')}</Badge></td><td>{formatDateTime(order.createdAt)}</td><td>{formatMoney(order.totalAmount, 'ETB')}</td><td><Badge variant="neutral">{order.paymentStatus.replaceAll('_',' ')}</Badge></td><td><Badge variant="neutral">{order.fulfillmentStatus.replaceAll('_',' ')}</Badge></td></tr>)}
      </tbody></table></div> : null}
      {data ? <div className="mt-4 flex items-center justify-between"><span className="text-xs text-muted-foreground">Page {data.pagination.page} of {Math.max(1, data.pagination.totalPages)}. {data.pagination.total} orders.</span><div className="flex gap-2"><MerchantButton disabled={page <= 1} onClick={() => { const next=new URLSearchParams(searchParams); next.set('page',String(page-1)); setSearchParams(next); }}>Previous</MerchantButton><MerchantButton disabled={page >= data.pagination.totalPages} onClick={() => { const next=new URLSearchParams(searchParams); next.set('page',String(page+1)); setSearchParams(next); }}>Next</MerchantButton></div></div> : null}
    </MerchantSection>
  </MerchantPage>;
}
