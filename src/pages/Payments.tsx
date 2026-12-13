import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowDownLeft, ArrowUpRight, Paperclip, Pencil } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import PurchaseDialog from '@/components/purchases/PurchaseDialog';
import RecordTable from '@/components/data-table/RecordTable';
import ReceivePayment from '@/components/invoices/ReceivePayment';
import { PageHeader } from '@/components/shared/Workspace';
import { usePermissions } from '@/contexts/PermissionContext';
import type { Tables } from '@/integrations/supabase/types';

export default function Payments() {
  const { canRead, canWrite } = usePermissions();
  const [params,setParams] = useSearchParams();
  const [receive,setReceive] = useState(false);
  const [pay,setPay] = useState(false);
  const [edit,setEdit] = useState<Tables<'purchases'>>();
  const cache = useQueryClient();
  const refresh = () => cache.invalidateQueries({queryKey:['list']});
  const banking = canRead('banking');
  const status = banking ? {status:{pending:'Pending reconciliation',reconciled:'Reconciled'}} : {};
  const tab = params.get('tab')==='sent' && canRead('purchases') ? 'sent' : 'received';
  return <div className="space-y-5">
    <PageHeader title="Payments" description="Track money in and out, including credits and purchases.">
      {canWrite('vendors') && <Button variant="ghost" asChild><Link to="/vendors/new">New vendor</Link></Button>}
      {canWrite('purchases') && <Button variant="outline" onClick={()=>setPay(true)}><ArrowUpRight />Make payment</Button>}
      {canWrite('payments') && canWrite('invoices') && <Button onClick={()=>setReceive(true)}><ArrowDownLeft />Record payment</Button>}
    </PageHeader>
    <Tabs value={tab} onValueChange={tab=>setParams({tab})}>
      <TabsList>
        <TabsTrigger value="received">Received</TabsTrigger>
        {canRead('purchases') && <TabsTrigger value="sent">Sent & purchases</TabsTrigger>}
      </TabsList>
      <TabsContent value="received">
        <RecordTable resource="payments" initialSort="-date" recordPath={row=>canRead('invoices') ? `/invoices/${row.invoice_id}` : null}
          columns={[['invoice_number','Invoice'],['client','Client'],['date','Date','date'],['method','Method','badge'],['reference','Reference'],['amount','Received','money'],
            ...(banking ? [['status','Status','badge'] as const] : [])]}
          filters={{...status,method:{bank_transfer:'Bank transfer',card:'Card',credit:'Client credit',cash:'Cash',paypal:'PayPal',cheque:'Cheque',other:'Other'}}}
          empty="Record a payment against an issued invoice." />
      </TabsContent>
      <TabsContent value="sent">
        <RecordTable resource="purchases" initialSort="-date" recordPath={()=>null}
          columns={[['description','Purchase'],['vendor','Vendor'],['date','Date','date'],['reference','Reference'],['tax_amount','Tax','money'],['total','Total','money'],
            ...(banking ? [['status','Status','badge'] as const] : [])]}
          filters={status} additionalFilters={['vendor_id']}
          rowActions={row=><>
            {row.receipt_url && <Button asChild size="icon" variant="ghost">
              <a aria-label="View receipt" href={String(row.receipt_url)} target="_blank" rel="noreferrer"><Paperclip /></a>
            </Button>}
            {canWrite('purchases') && row.status!=='reconciled' && <Button size="icon" aria-label="Edit purchase" variant="ghost" onClick={()=>setEdit(row as unknown as Tables<'purchases'>)}><Pencil /></Button>}
          </>}
          empty="Add a supplier payment and allocate costs to jobs or stock." />
      </TabsContent>
    </Tabs>
    {receive && <ReceivePayment close={()=>setReceive(false)} saved={refresh} />}
    {(pay || edit) && <PurchaseDialog purchase={edit} vendorId={params.get('vendor_id')} close={()=>{setPay(false);setEdit(null);}}
      saved={()=>{setParams({tab:'sent'});refresh();}} />}
  </div>;
}
