import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownLeft, ArrowUpRight, Paperclip, Pencil, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import PurchaseDialog from '@/components/purchases/PurchaseDialog';
import RecordTable from '@/components/data-table/RecordTable';
import ReceivePayment from '@/components/invoices/ReceivePayment';
import { ErrorState, LoadingState, Metric, PageHeader } from '@/components/shared/Workspace';
import { useAuth } from '@/contexts/AuthContext';
import { useBranding } from '@/contexts/BrandingContext';
import { usePermissions } from '@/contexts/PermissionContext';
import { workspace } from '@/lib/records';
import type { Tables } from '@/integrations/supabase/types';

interface PaymentSummary {
  income: { total: number; count: number } | null;
  expenses: { total: number; count: number } | null;
  net: number | null;
}

export default function Payments() {
  const { user } = useAuth();
  const { formatCurrency } = useBranding();
  const { canRead, canWrite } = usePermissions();
  const [params,setParams] = useSearchParams();
  const [receive,setReceive] = useState(false);
  const [pay,setPay] = useState(false);
  const [edit,setEdit] = useState<Tables<'purchases'>>();
  const cache = useQueryClient();
  const readPayments = canRead('payments');
  const readPurchases = canRead('purchases');
  const canReceive = canWrite('payments') && canWrite('invoices');
  const canPay = canWrite('purchases');
  const summary = useQuery({
    queryKey: ['payment-summary', user.id, readPayments, readPurchases],
    queryFn: () => workspace<PaymentSummary>('payment-summary'),
    enabled: readPayments || readPurchases,
  });
  const banking = canRead('banking');
  const status = banking ? {status:{pending:'Pending reconciliation',reconciled:'Reconciled'}} : {};
  const tab = readPurchases && (params.get('tab') === 'sent' || !readPayments) ? 'sent' : 'received';
  const income = readPayments && summary.data?.income;
  const expenses = readPurchases && summary.data?.expenses;
  const net = readPayments && readPurchases ? summary.data?.net : null;
  const receiveAction = canReceive && <Button onClick={()=>setReceive(true)}><ArrowDownLeft />Receive payment</Button>;
  const payAction = canPay && <Button variant="outline" onClick={()=>setPay(true)}><ArrowUpRight />Pay vendor</Button>;

  function refreshPurchase() {
    setParams({tab:'sent'});
    for (const key of ['payment-summary', 'list', 'today', 'job', 'profitability']) {
      void cache.invalidateQueries({queryKey:[key,user.id]});
    }
  }

  return <div className="space-y-5">
    <PageHeader title="Payments" description="Track money in and out, including credits and purchases.">
      {canWrite('vendors') && <Button variant="ghost" asChild><Link to="/vendors/new">New vendor</Link></Button>}
      {payAction}
      {receiveAction}
    </PageHeader>
    {(readPayments || readPurchases) && (summary.error ?
      <ErrorState message="Could not load payment totals" retry={summary.refetch} /> : summary.isLoading ? <LoadingState /> :
      <section aria-label="All-time payment summary" className="grid gap-3 sm:grid-cols-[repeat(auto-fit,minmax(10rem,1fr))]">
        {income && <Metric label="Income" icon={ArrowDownLeft}
          value={<span className="text-success">{formatCurrency(income.total)}</span>}
          note={`${income.count} cash receipt${income.count === 1 ? '' : 's'} · All time`} />}
        {expenses && <Metric label="Expenses" icon={ArrowUpRight}
          value={<span className="text-destructive">{formatCurrency(expenses.total)}</span>}
          note={`${expenses.count} vendor payment${expenses.count === 1 ? '' : 's'} · All time`} />}
        {net != null && <Metric label="Net" icon={Wallet}
          value={<span className={net < 0 ? 'text-destructive' : 'text-success'}>{formatCurrency(net)}</span>}
          note="Income less expenses · All time" />}
      </section>)}
    <Tabs value={tab} onValueChange={tab=>setParams({tab})}>
      <TabsList>
        {readPayments && <TabsTrigger value="received">Received</TabsTrigger>}
        {readPurchases && <TabsTrigger value="sent">Sent & purchases</TabsTrigger>}
      </TabsList>
      {readPayments && <TabsContent value="received">
        <RecordTable resource="payments" initialSort="-date" recordPath={row=>canRead('invoices') ? `/invoices/${row.invoice_id}` : null}
          columns={[['invoice_number','Invoice'],['client','Client'],['date','Date','date'],['method','Method','badge'],['reference','Reference'],['amount','Received','money'],
            ...(banking ? [['status','Status','badge'] as const] : [])]}
          filters={{...status,method:{bank_transfer:'Bank transfer',card:'Card',credit:'Client credit',cash:'Cash',paypal:'PayPal',cheque:'Cheque',other:'Other'}}}
          empty={<div className="space-y-3">
            <p>Record a payment against an issued invoice.</p>
            {receiveAction}
          </div>} />
      </TabsContent>}
      {readPurchases && <TabsContent value="sent">
        <RecordTable resource="purchases" initialSort="-date" recordPath={()=>null}
          columns={[['description','Purchase'],['vendor','Vendor'],['date','Date','date'],['reference','Reference'],['tax_amount','Tax','money'],['total','Total','money'],
            ...(banking ? [['status','Status','badge'] as const] : [])]}
          filters={status} additionalFilters={['vendor_id']}
          rowActions={row=><>
            {row.receipt_url && <Button asChild size="icon" variant="ghost">
              <a aria-label="View receipt" href={String(row.receipt_url)} target="_blank" rel="noreferrer"><Paperclip /></a>
            </Button>}
            {canPay && row.status!=='reconciled' && <Button size="icon" aria-label="Edit purchase" variant="ghost" onClick={()=>setEdit(row as unknown as Tables<'purchases'>)}><Pencil /></Button>}
          </>}
          empty={<div className="space-y-3">
            <p>Add a supplier payment and allocate costs to jobs or stock.</p>
            {payAction}
          </div>} />
      </TabsContent>}
    </Tabs>
    {receive && canReceive && <ReceivePayment close={()=>setReceive(false)} saved={()=>{
      if (tab !== 'received') setParams({tab:'received'});
    }} />}
    {canPay && (pay || edit) && <PurchaseDialog purchase={edit} vendorId={params.get('vendor_id')} close={()=>{setPay(false);setEdit(null);}}
      saved={refreshPurchase} />}
  </div>;
}
