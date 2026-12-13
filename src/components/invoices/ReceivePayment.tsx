import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Field, Picker } from '@/components/shared/Editor';
import { ErrorState, LoadingState } from '@/components/shared/Workspace';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { useBranding } from '@/contexts/BrandingContext';
import { usePermissions } from '@/contexts/PermissionContext';
import { dayKey, humanize } from '@/lib/formatting';
import { round } from '@/lib/invoices';
import { workspace } from '@/lib/records';

interface ReceiptOptions {
  invoices: { id: string; invoice_number: string; client: string | null; due: number; available: number }[];
  banks: { id: string; name: string }[];
}

export default function ReceivePayment({ invoiceId, close, saved }: {invoiceId?:string;close:()=>void;saved:()=>void}) {
  const {user} = useAuth();
  const { permissions } = usePermissions();
  const {formatCurrency} = useBranding();
  const {toast} = useToast();
  const [id,setId] = useState(invoiceId);
  const [payment,setPayment] = useState({date:dayKey(),method:'bank_transfer',reference:'',notes:'',bank:''});
  const [enteredCredit,setEnteredCredit] = useState<string>();
  const [enteredAmount,setEnteredAmount] = useState<string>();
  const cache = useQueryClient();
  const {data,error,refetch} = useQuery({
    queryKey:['receipt-options',user.id,invoiceId,permissions],
    gcTime:0,
    // Never change the suggested cash amount while a receipt is being entered.
    refetchOnWindowFocus:false,
    refetchOnReconnect:false,
    queryFn: () => workspace<ReceiptOptions>('receipt-options', { invoiceId }),
  });
  const invoice = data?.invoices.find(i => i.id === id);
  const due = invoice?.due ?? 0;
  const available = invoice?.available ?? 0;
  const creditLimit = Math.min(available,due);
  const creditValue = enteredCredit ?? creditLimit.toFixed(2);
  const credit = Number(creditValue);
  const amountValue = enteredAmount ?? Math.max(0,round(due-credit)).toFixed(2);
  const amount = Number(amountValue);
  const remaining = round(due-credit-amount);
  const canSave = invoice && amountValue !== '' && creditValue !== ''
    && Number.isFinite(amount) && amount >= 0 && credit >= 0 && credit <= creditLimit && amount+credit > 0;
  const save = useMutation({
    mutationFn: () => workspace('receive',{ ...payment,invoice_id:id,expectedDue:due,credit,amount,bank:amount > 0 ? payment.bank : null }),
    onSuccess: () => {
      for (const key of ['payment-summary', 'list', 'today', 'client']) {
        void cache.invalidateQueries({queryKey:[key,user.id]});
      }
      // The invoice detail caller refreshes its own record through saved().
      void cache.invalidateQueries({queryKey:['invoice',user.id],refetchType:'none'});
      toast({title:amount > 0 ? 'Payment recorded' : 'Client credit applied'});
      saved();
      close();
    },
  });
  return <Dialog open onOpenChange={open => !open && !save.isPending && close()}>
    <DialogContent className="flex max-h-[95dvh] max-w-[min(95vw,34rem)] flex-col gap-0 overflow-hidden p-0" aria-describedby={undefined}>
      <DialogTitle className="border-b px-5 py-4 sm:px-6">Receive payment</DialogTitle>
      {error ? <ErrorState message="Could not load open invoices" retry={refetch} /> : !data ? <LoadingState /> :
        <form className="flex min-h-0 flex-col" onSubmit={e => {e.preventDefault();if (!save.isPending && canSave) save.mutate();}}>
          <div className="space-y-4 overflow-y-auto overscroll-contain px-5 py-4 sm:px-6">
            <Picker label="Invoice" required value={id} disabled={!!invoiceId || save.isPending}
              options={data.invoices.map(i => ({id:i.id,name:[i.invoice_number,i.client,formatCurrency(i.due)].filter(Boolean).join(' · ')}))}
              onChange={v => {setId(v);setEnteredCredit(undefined);setEnteredAmount(undefined);save.reset();}} />
            {invoiceId && !invoice ? <p>This invoice is no longer awaiting payment.</p> :
              !data.invoices.length && <p>No invoices awaiting payment.</p>}
            {invoice && <>
              {creditLimit > 0 && <div className="space-y-2 rounded-lg border p-3">
                <p className="text-sm text-muted-foreground">{formatCurrency(available)} available in client credit</p>
                <Field label="Credit to apply" type="number" min="0" max={creditLimit} step=".01" required
                  value={creditValue} onChange={e=>setEnteredCredit(e.target.value)} />
                <p className="text-xs text-muted-foreground">Credit is applied automatically up to the balance. Adjust it or enter 0 to skip.</p>
              </div>}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Field label="Amount received" type="number" min="0" step=".01" required value={amountValue}
                    aria-describedby="received-help" onChange={e => setEnteredAmount(e.target.value)} />
                  <p id="received-help" className="text-xs text-muted-foreground">Enter the money actually received. Use 0 for a credit-only receipt.</p>
                </div>
                <Field label="Payment date" type="date" required value={payment.date} onChange={e=>setPayment({...payment,date:e.target.value})} />
                {amount > 0 && <>
                  <Picker label="Method" required value={payment.method} options={['bank_transfer','cash','card','cheque','paypal','other'].map(id=>({id,name:humanize(id)}))} onChange={method=>setPayment({...payment,method})} />
                  {!!data.banks.length && <Picker label="Deposit account" options={data.banks} value={payment.bank} onChange={bank=>setPayment({...payment,bank})} />}
                  <Field label="Reference" value={payment.reference} onChange={e=>setPayment({...payment,reference:e.target.value})} />
                </>}
                <Field label="Notes" value={payment.notes} onChange={e=>setPayment({...payment,notes:e.target.value})} />
              </div>
            </>}
          </div>
          {invoice && <div className="shrink-0 space-y-2 border-t px-5 py-4 sm:px-6">
            <p className="money text-xs text-muted-foreground">
              Currently due: {formatCurrency(due)}{credit > 0 && ` · Client credit applied: ${formatCurrency(credit)}`}
            </p>
            <p aria-live="polite" className="money flex flex-wrap justify-between gap-1 font-semibold">
              <span>{remaining < 0 ? 'New client credit' : 'Remaining balance'}</span>
              <span>{formatCurrency(Math.abs(remaining))}</span>
            </p>
            {save.error && <p role="alert" className="text-destructive">{save.error.message}</p>}
            <Button className="w-full" disabled={save.isPending || !canSave}>
              {save.isPending ? 'Saving…' : amount > 0 ? `Record ${formatCurrency(amount)} received` : credit > 0 ? 'Apply client credit' : 'Record payment'}
            </Button>
          </div>}
        </form>}
    </DialogContent>
  </Dialog>;
}
