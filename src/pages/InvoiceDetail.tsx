import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { addDays, parseISO } from 'date-fns';
import { ArrowLeft, Check, CreditCard, Download, Eye, Mail, Pencil, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import ReceivePayment from '@/components/invoices/ReceivePayment';
import { ConfirmDelete, Field, Picker, SaveBar } from '@/components/shared/Editor';
import { ErrorState, LoadingState, PageHeader, StatusBadge } from '@/components/shared/Workspace';
import { useToast } from '@/hooks/use-toast';
import { useJob } from '@/hooks/useJob';
import { useWorkspace } from '@/hooks/useWorkspace';
import { useAuth } from '@/contexts/AuthContext';
import { useBranding } from '@/contexts/BrandingContext';
import { usePermissions } from '@/contexts/PermissionContext';
import { dayKey, displayDate, humanize } from '@/lib/formatting';
import { downloadInvoices, emailInvoice, round, taxFields, workLines } from '@/lib/invoices';
import { workspace } from '@/lib/records';
import type { BillingData, Invoice, Line } from '@/lib/invoices';
import type { JobWorkspace } from '@/hooks/useJob';

const dueOn = (date:string, days:number) => date ? dayKey(addDays(parseISO(date),days)) : '';
const net = (l:Line) => round(l.quantity*l.unit_price);
const taxAmount = (l:Line) => round(net(l)*l.tax_rate/100);

export default function InvoiceDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const { canRead, canWrite } = usePermissions();
  const [params] = useSearchParams();
  const [editing, setEditing] = useState(id === 'new');
  const [receiving, setReceiving] = useState(false);
  const job = useJob(id === 'new' && canRead('jobs') ? params.get('job') : null);
  const { data, error, refetch } = useQuery({
    queryKey:['invoice',user.id,id],
    gcTime:0,
    // A new document revision remounts the editor. Keep in-progress edits intact.
    refetchOnWindowFocus: !editing,
    refetchOnReconnect: !editing,
    queryFn:() => workspace<BillingData>('invoice',{id}),
  });
  const { back } = useWorkspace(data?.invoice?.invoice_number);
  if (error || job.error) return <ErrorState message={(error || job.error).message} retry={() => {refetch();if (job.error) job.refetch();}} />;
  if (!data || job.isLoading) return <LoadingState />;
  const canReceive = canWrite('invoices') && canWrite('payments');
  return <>
    <DocumentWorkspace key={`${id}-${data.invoice?.updated_at}-${data.invoice?.status}-${data.invoice?.amount_paid}`}
      data={data} initialJob={job.data} back={back} refresh={refetch} editing={editing} setEditing={setEditing}
      onReceive={canReceive ? () => setReceiving(true) : undefined} />
    {/* A refreshed invoice can change the workspace key. Keep the user's receipt and its original balance until submission. */}
    {receiving && canReceive && <ReceivePayment invoiceId={id} close={()=>setReceiving(false)} saved={refetch} />}
  </>;
}

function DocumentWorkspace({ data, initialJob, back, refresh, editing, setEditing, onReceive }: {
  data: BillingData; initialJob?: JobWorkspace; back: string; refresh: () => void;
  editing: boolean; setEditing: (value: boolean) => void; onReceive?: () => void;
}) {
  const { invoice, company, clients, jobs, taxes, payments, history } = data;
  const { canWrite, canRead } = usePermissions();
  const writable = canWrite('invoices');
  const { toast } = useToast();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const initialClient = clients.find(c=>c.id===(initialJob?.job.client_id || params.get('client')));
  const tax = taxes.find(t=>t.id===company.default_tax_rate_id) || taxes.find(t=>t.is_default)
    || {id:null,name:'Tax',rate:company.default_tax_rate ?? 0,is_default:true};
  const [draft,setDraft] = useState<Partial<Invoice>>(() => invoice || {
    client_id:initialClient?.id,job_id:initialJob?.job.id,issue_date:dayKey(),
    due_date:dueOn(dayKey(), initialClient?.payment_terms ?? company.default_payment_terms ?? 14),status:'draft',
  });
  const [lines,setLines] = useState<Line[]>(() => invoice ? data.lines : initialJob ? workLines(initialJob,tax) : []);
  const [preview,setPreview] = useState(false);
  const [dialog,setDialog] = useState('');
  const [recipient,setRecipient] = useState('');
  const [message,setMessage] = useState('');
  const { data:jobData } = useJob(canRead('jobs') ? draft.job_id : null);
  const client = clients.find(c=>c.id===draft.client_id);
  const job = jobs.find(j=>j.id===draft.job_id);
  const issuer = data.trading.find(t=>t.id===(job?.trading_name_id || data.defaultTrading));
  const trading = issuer?.name || company.trading_name;
  const abn = issuer?.abn || company.abn;
  const companyName = company.name || 'WattleDesk';
  const terms = client?.payment_terms ?? company.default_payment_terms ?? 14;
  const invoiceNumber = draft.invoice_number ?? data.number;
  const { formatCurrency:money } = useBranding();
  const subtotal = round(lines.reduce((n,l)=>n+net(l),0));
  const taxTotal = round(lines.reduce((n,l)=>n+taxAmount(l),0));
  const total = editing ? round(subtotal+taxTotal) : invoice.total;
  const balance = round(Math.max(0,total-(invoice?.amount_paid || 0)));
  const open = ['sent','partially_paid','overdue'].includes(invoice?.status);
  const expired = open && invoice.due_date<dayKey();
  const linked = lines.some(l=>l.timesheet_id || l.expense_id || l.job_asset_id);
  const available = jobData ? workLines(jobData,tax).filter(l=>!lines.some(row=>
    l.expense_id && row.expense_id===l.expense_id || l.timesheet_id && row.timesheet_id===l.timesheet_id)) : [];
  const rentals = jobData?.equipment.filter(r=>r.is_active && !r.billed && !lines.some(l=>l.job_asset_id===r.id)) || [];
  const action = useMutation({
    mutationFn: async (key:string) => {
      if (key==='save') {
        const result = await workspace<{id:string}>('save-invoice',{ ...draft, lines });
        if (!invoice) navigate(`/invoices/${result.id}`,{replace:true});
        else {setEditing(false);refresh();}
        toast({title:'Draft saved'});
        return;
      }
      if (key==='download') return downloadInvoices([invoice.id], invoice.invoice_number);
      if (key==='email') await emailInvoice(invoice.id,recipient,message,open);
      else await workspace('invoice-status',{id:invoice.id,action:key});
      setDialog('');
      toast({title:key==='email' ? 'Email sent' : key==='delete' ? 'Draft deleted' : key==='sent' ? 'Invoice marked as sent' : 'Invoice updated'});
      if (key==='delete') navigate(back); else refresh();
    },
    onError:err=>toast({title:'Could not complete action',description:err.message,variant:'destructive'}),
  });
  const busy = action.isPending;
  const update = (i:number,values:Partial<Line>) => setLines(lines.map((l,index)=>index===i ? {...l,...values} : l));
  const cancel = () => {
    if (!invoice) return navigate(initialJob ? `/jobs/${initialJob.job.id}` : back);
    setLines(data.lines);setDraft(invoice);setPreview(false);setEditing(false);
  };
  function handleEmail() {
    setRecipient(client?.email || '');
    setMessage(open ? `A reminder that ${money(balance)} is due on ${displayDate(invoice.due_date)}. Thank you.` : 'Please find your invoice below. Thank you for your business.');
    setDialog('email');
  }
  const totals = <dl className="money grid grid-cols-[1fr_auto] gap-x-3 gap-y-3 text-sm [&>dd]:text-right">
    <dt>Subtotal</dt><dd>{money(editing ? subtotal : invoice.subtotal)}</dd>
    <dt>Tax</dt><dd>{money(editing ? taxTotal : invoice.tax_total)}</dd>
    <dt className="font-semibold">Total</dt><dd className="font-semibold">{money(total)}</dd>
    {!!invoice?.amount_paid && <><dt>Paid</dt><dd>{money(invoice.amount_paid)}</dd></>}
    {!['void','written_off'].includes(draft.status) && <div className="col-span-2 flex flex-wrap justify-between gap-2 border-t pt-3 text-lg font-semibold"><dt>Balance due</dt><dd>{money(balance)}</dd></div>}
  </dl>;
  const document = <article className="panel space-y-6 p-5 sm:p-8">
    <div className="flex flex-wrap justify-between gap-4 border-b pb-6">
      <div><h2 className="section-title">{companyName}</h2>{trading && trading!==companyName && <p>Trading as {trading}</p>}
        <p className="whitespace-pre-line text-muted-foreground">{[company.address,company.email,abn && `ABN ${abn}`].filter(Boolean).join('\n')}</p></div>
      <div><div className="eyebrow">Invoice</div><div className="text-xl font-semibold">{invoiceNumber}</div></div>
    </div>
    <div className="flex flex-wrap justify-between gap-4">
      <div><p className="eyebrow">Bill to</p><p className="font-medium">{client?.name || '—'}</p><p className="whitespace-pre-wrap text-muted-foreground">{client?.billing_address}</p></div>
      <div><p className="eyebrow">Issued</p>{displayDate(draft.issue_date)}</div>
      <div><p className="eyebrow">Due</p>{displayDate(draft.due_date)}</div>
    </div>
    <div className="divide-y border-y">{lines.map((l,i)=><div key={i} className="flex flex-wrap justify-between gap-3 py-3">
      <div className="min-w-32 flex-1 break-words">{l.description}<p className="text-xs text-muted-foreground">{l.quantity} × {money(l.unit_price)} · {l.tax_name || 'Tax'} {l.tax_rate}%</p></div>
      <span className="money">{money(round(net(l)+taxAmount(l)))}</span>
    </div>)}</div>
    <div className="ml-auto max-w-xs">{totals}</div>
    {issuer?.details && <div className="space-y-2 rounded-lg bg-muted p-4"><h3 className="font-semibold">Payment details</h3>
      <p className="whitespace-pre-wrap break-words">{issuer.details}</p></div>}
    {draft.notes && <p className="whitespace-pre-wrap">{draft.notes}</p>}
    {draft.terms && <p className="whitespace-pre-wrap text-muted-foreground">{draft.terms}</p>}
  </article>;
  return <div className="space-y-5">
    <Link to={back} className="quiet-link inline-flex items-center gap-1 text-xs"><ArrowLeft className="size-4" />Invoices</Link>
    <PageHeader title={invoice?.invoice_number || 'New invoice'} description={<div className="flex flex-wrap items-center gap-2">
      <StatusBadge value={expired?'overdue':draft.status} />{client && <Link className="quiet-link" to={`/clients/${client.id}`}>{client.name}</Link>}
      {job && <Link className="quiet-link" to={`/jobs/${job.id}`}>{job.job_number}</Link>}
    </div>}>
      {editing ? <Button variant="outline" onClick={()=>setPreview(!preview)}><Eye />{preview?'Back to editor':'Preview'}</Button> : <>
        {writable && invoice.status==='draft' && <Button variant="outline" onClick={()=>setEditing(true)}><Pencil />Edit draft</Button>}
        <Button variant="outline" disabled={busy} onClick={()=>action.mutate('download')}><Download />Download PDF</Button>
        {writable && !['void','written_off'].includes(invoice.status) && <Button variant="outline" disabled={busy} onClick={handleEmail}><Mail />{open?'Send reminder':'Email invoice'}</Button>}
        {writable && invoice.status==='draft' && <Button disabled={busy} onClick={()=>action.mutate('sent')}><Check />Mark as sent</Button>}
        {open && onReceive && <Button onClick={onReceive}><CreditCard />Record payment</Button>}
      </>}
    </PageHeader>
    {editing ? <form className="space-y-4" onSubmit={e=>{e.preventDefault();if (!busy) action.mutate('save');}}>
      {preview ? document : <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_290px]">
        <div className="min-w-0 space-y-4">
          <section className="panel grid gap-4 p-5 sm:grid-cols-2">
            <Picker label="Client" required disabled={linked} value={draft.client_id} options={clients} onChange={client_id=>setDraft({...draft,client_id,job_id:null,
              due_date:dueOn(draft.issue_date,clients.find(c=>c.id===client_id)?.payment_terms ?? company.default_payment_terms ?? 14)})} />
            <Picker label="Job" value={draft.job_id} disabled={linked || !client} options={jobs.filter(j=>j.client_id===client?.id).map(j=>({...j,name:`${j.job_number} · ${j.name}`}))} onChange={job_id=>setDraft({...draft,job_id})} />
            <Field required label="Issue date" type="date" value={draft.issue_date} onChange={e=>setDraft({...draft,issue_date:e.target.value,due_date:dueOn(e.target.value,terms)})} />
            <Field required label={`Due date · ${terms} day terms`} type="date" min={draft.issue_date} value={draft.due_date} onChange={e=>setDraft({...draft,due_date:e.target.value})} />
          </section>
          <section className="panel divide-y">
            <div className="panel-heading"><h2 className="section-title">Line items</h2>
              <Button type="button" size="sm" variant="outline" onClick={()=>setLines([...lines,{...taxFields(tax),description:'',quantity:1,unit_price:0}])}><Plus />Add line</Button>
            </div>
            {linked && <p className="bg-accent px-5 py-3 text-xs text-accent-foreground">Linked work is reserved when you save. Remove a line to leave it unbilled.</p>}
            {lines.map((l,i)=><div key={i} className="space-y-3 p-4">
              <div className="flex items-end gap-2">
                <div className="min-w-0 flex-1"><Field label={`Description ${i+1}`} required value={l.description} onChange={e=>update(i,{description:e.target.value})} /></div>
                <Button type="button" variant="ghost" size="icon" aria-label={`Remove line ${i+1}`} onClick={()=>setLines(lines.filter((_,n)=>n!==i))}><Trash2 /></Button>
              </div>
              <div className="grid grid-cols-2 items-end gap-3 sm:grid-cols-[1fr_1.5fr_1.5fr_auto]">
                <Field label="Qty" required type="number" step="any" min=".001" value={l.quantity ?? ''} onChange={e=>update(i,{quantity:e.target.value ? Number(e.target.value):null})} />
                <Field label="Unit price" required type="number" step=".01" value={l.unit_price ?? ''} onChange={e=>update(i,{unit_price:e.target.value ? Number(e.target.value):null})} />
                <label className="grid gap-2 font-medium">Tax<select className="h-10 rounded-lg border bg-background px-2 font-normal" value={l.tax_rate_id || ''} onChange={e=>update(i,taxFields(taxes.find(t=>t.id===e.target.value)))}>
                  <option value="">{l.tax_rate_id ? 'No tax' : `${l.tax_rate}%`}</option>{taxes.map(t=><option value={t.id} key={t.id}>{t.name} {t.rate}%</option>)}
                </select></label>
                <span className="money py-2 text-right font-semibold">{money(round(net(l)+taxAmount(l)))}</span>
              </div>
            </div>)}
            {!lines.length && <p className="p-5 text-muted-foreground">Add a line or choose unbilled work from a job.</p>}
            {!!(available.length+rentals.length) && <div className="flex flex-wrap gap-2 p-4">
              {!!available.length && <Button variant="outline" type="button" onClick={()=>setLines([...lines,...available])}>Add unbilled work ({available.length})</Button>}
              {rentals.map(r=><Button key={r.id} type="button" variant="outline" onClick={()=>setLines([...lines,{...taxFields(tax),description:`${r.name} rental · ${r.billing_frequency}`,quantity:1,unit_price:r.rental_rate,job_asset_id:r.id}])}>+ {r.name}</Button>)}
            </div>}
          </section>
          <section className="panel grid gap-4 p-5 sm:grid-cols-2">
            <label>Notes<Textarea className="mt-2" value={draft.notes || ''} onChange={e=>setDraft({...draft,notes:e.target.value})} /></label>
            <label>Terms<Textarea className="mt-2" value={draft.terms || ''} onChange={e=>setDraft({...draft,terms:e.target.value})} /></label>
          </section>
        </div>
        <aside className="panel space-y-5 p-5 xl:sticky xl:top-20">
          <Field label="Invoice number" required value={invoiceNumber} onChange={e=>{
            const value = e.target.value;
            setDraft({...draft,invoice_number:!invoice && value===data.number ? undefined : value});
          }} />
          {!invoice && <p className="text-sm text-muted-foreground">The next number is assigned when you save. Edit this field to use a custom number.</p>}
          {totals}
          {client?.credit>0 && <p className="text-muted-foreground">{money(client.credit)} credit available at payment</p>}
        </aside>
      </div>}
      {action.error && <p className="text-destructive" role="alert">{action.error.message}</p>}
      <SaveBar dirty={!!lines.length || !!draft.client_id} cancel={cancel} pending={busy} label="Save draft">
        {invoice && <ConfirmDelete title="Delete draft?" description="Linked work will be available for billing again." onConfirm={()=>action.mutate('delete')} />}
      </SaveBar>
    </form> : <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
      {document}
      <aside className="space-y-4">
        <section className="panel space-y-3 p-5">
          <h2 className="section-title">Payment history</h2>
          {!payments.length && <p className="text-muted-foreground">No payments recorded.</p>}
          {payments.map(p=><div key={p.id} className="border-t pt-3"><p className="money font-semibold">{money(p.amount)}</p>{humanize(p.method)} · {displayDate(p.date)}<p>{p.reference}</p></div>)}
        </section>
        <section className="panel space-y-3 p-5">
          <h2 className="section-title">Activity</h2>
          {history.map((h,i)=><div key={i} className="border-t pt-3">
            {h.emailed_to ? <>{h.reminder ? 'Reminder sent' : 'Invoice emailed'}<p className="break-all text-sm">{h.emailed_to}</p></> :
              <>{humanize(h.action)} · {humanize(h.status || 'draft')}</>}
            <p className="text-xs text-muted-foreground">{displayDate(h.created_at,'d MMM yyyy, HH:mm')}</p>
          </div>)}
          {writable && (open || invoice.status==='draft') && <div className="flex flex-wrap gap-2 border-t pt-3">
            {!invoice.amount_paid && <Button size="sm" variant="outline" onClick={()=>setDialog('void')}>Void</Button>}
            {open && <Button size="sm" variant="outline" onClick={()=>setDialog('written_off')}>Write off balance</Button>}
          </div>}
        </section>
      </aside>
    </div>}
    {dialog && <Dialog open onOpenChange={v=>!v && setDialog('')}>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>{dialog==='email' ? open?'Send reminder':'Email invoice' : dialog==='void'?'Void this invoice?':'Write off the outstanding balance?'}</DialogTitle>
        <form className="space-y-4" onSubmit={e=>{e.preventDefault();if (!busy) action.mutate(dialog);}}>
          {dialog==='email' ? <>
            <Field required type="email" label="Recipient" value={recipient} onChange={e=>setRecipient(e.target.value)} />
            <label>Message<Textarea className="mt-2" value={message} onChange={e=>setMessage(e.target.value)} /></label>
            <p className="text-sm text-muted-foreground">{invoice.invoice_number} · {money(total)} · The complete invoice is included in the email.</p>
          </> : <p>{dialog==='void' ? 'Linked work will be available for billing again.' : `${money(balance)} will be removed from receivables.`} This closes the invoice.</p>}
          {action.error && <p role="alert" className="text-destructive">{action.error.message}</p>}
          <Button disabled={busy}>{dialog==='email'?'Send email':'Confirm'}</Button>
        </form>
      </DialogContent>
    </Dialog>}
  </div>;
}
