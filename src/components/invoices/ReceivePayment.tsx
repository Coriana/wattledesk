import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Field, Picker } from '@/components/shared/Editor';
import { ErrorState, LoadingState } from '@/components/shared/Workspace';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { useBranding } from '@/contexts/BrandingContext';
import { usePermissions } from '@/contexts/PermissionContext';
import { supabase } from '@/integrations/supabase/client';
import { dayKey, humanize } from '@/lib/formatting';
import { round } from '@/lib/invoices';
import { unwrap, workspace } from '@/lib/records';
import type { Invoice } from '@/lib/invoices';

type Outstanding = Invoice & {clients?: {name:string}};

export default function ReceivePayment({ invoiceId, close, saved }: {invoiceId?:string;close:()=>void;saved:()=>void}) {
  const {user} = useAuth();
  const {canWrite} = usePermissions();
  const canDeposit = canWrite('banking');
  const {formatCurrency} = useBranding();
  const {toast} = useToast();
  const [id,setId] = useState(invoiceId);
  const [payment,setPayment] = useState({date:dayKey(),method:'bank_transfer',amount:'',credit:'',reference:'',notes:'',bank:''});
  const {data,error,refetch} = useQuery({
    queryKey:['receipt-options',user.id,canDeposit],
    gcTime:0,
    queryFn:async () => {
      const invoices:Outstanding[] = unwrap(await supabase.from('invoices').select('*,clients(name)').in('status',['sent','partially_paid','overdue']).order('due_date'));
      const credits:Invoice[] = unwrap(await supabase.from('invoices').select('client_id,amount_paid,total').eq('status','paid'));
      const banks:{id:string;name:string}[] = canDeposit ? unwrap(await supabase.from('bank_accounts').select('id,name').eq('is_active',true)) : [];
      return {invoices,credits,banks};
    },
  });
  const invoice = data?.invoices.find(i => i.id === id);
  const due = invoice ? round(invoice.total-invoice.amount_paid) : 0;
  const available = round(data?.credits.filter(i => i.client_id === invoice?.client_id).reduce((n,i)=>n+Math.max(0,i.amount_paid-i.total),0) || 0);
  const credit = Number(payment.credit || 0);
  const defaultAmount = Math.max(0, round(due-credit));
  const amount = payment.amount === '' ? defaultAmount : Number(payment.amount);
  const remaining = round(due-credit-amount);
  const save = useMutation({
    mutationFn: () => workspace('receive',{ ...payment,invoice_id:id,credit,amount }),
    onSuccess: () => { toast({title:'Payment recorded'});saved();close(); },
  });
  return <Dialog open onOpenChange={open => !open && close()}>
    <DialogContent aria-describedby={undefined}>
      <DialogTitle>Record payment</DialogTitle>
      {error ? <ErrorState message="Could not load open invoices" retry={refetch} /> : !data ? <LoadingState /> :
        <form className="space-y-4" onSubmit={e => {e.preventDefault();if (!save.isPending && invoice) save.mutate();}}>
          <Picker label="Invoice" required value={id} disabled={!!invoiceId}
            options={data.invoices.map(i => ({id:i.id,name:`${i.invoice_number} · ${i.clients?.name || ''} · ${formatCurrency(i.total-i.amount_paid)}`}))}
            onChange={v => {setId(v);setPayment({...payment,credit:'',amount:''});}} />
          {invoiceId && !invoice ? <p>This invoice is no longer awaiting payment.</p> :
            !data.invoices.length && <p>No invoices awaiting payment.</p>}
          {invoice && <>
            {available>0 && <Field label={`Apply credit · ${formatCurrency(available)} available`} type="number" min="0" max={Math.min(available,due)} step=".01" value={payment.credit} onChange={e=>setPayment({...payment,credit:e.target.value})} />}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Field id="received" label="Amount received" type="number" min="0" step=".01" placeholder={String(defaultAmount)} value={payment.amount}
                  aria-describedby="received-default" onChange={e => setPayment({...payment,amount:e.target.value})} />
                <p id="received-default" className="text-xs text-muted-foreground">Leave blank to record {formatCurrency(defaultAmount)}.</p>
              </div>
              <Field label="Payment date" type="date" required value={payment.date} onChange={e=>setPayment({...payment,date:e.target.value})} />
              <Picker label="Method" required value={payment.method} options={['bank_transfer','cash','card','cheque','paypal','other'].map(id=>({id,name:humanize(id)}))} onChange={method=>setPayment({...payment,method})} />
              <Field label="Reference" value={payment.reference} onChange={e=>setPayment({...payment,reference:e.target.value})} />
            </div>
            {!!data.banks.length && <Picker label="Deposit account" options={data.banks} value={payment.bank} onChange={bank=>setPayment({...payment,bank})} />}
            <Field label="Notes" value={payment.notes} onChange={e=>setPayment({...payment,notes:e.target.value})} />
            <div className="space-y-2 rounded-lg bg-muted p-4">
              <p>Currently due: {formatCurrency(due)}</p>
              <p className="font-semibold">{remaining < 0 ? 'New client credit' : 'Remaining balance'}: {formatCurrency(Math.abs(remaining))}</p>
            </div>
            {save.error && <p role="alert" className="text-destructive">{save.error.message}</p>}
            <Button className="w-full" disabled={save.isPending || !(amount+credit>0)}>Confirm payment</Button>
          </>}
        </form>}
    </DialogContent>
  </Dialog>;
}
