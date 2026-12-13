import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import RecordTable from '@/components/data-table/RecordTable';
import { PageHeader } from '@/components/shared/Workspace';
import { useToast } from '@/hooks/use-toast';
import { usePermissions } from '@/contexts/PermissionContext';
import { emailInvoice, printInvoices } from '@/lib/invoices';
import { workspace } from '@/lib/records';
import type { RecordRow } from '@/components/data-table/RecordTable';

function InvoiceActions({ rows, refresh }: { rows:RecordRow[]; refresh:()=>void }) {
  const { canWrite } = usePermissions();
  const { toast } = useToast();
  const [busy,setBusy] = useState(false);
  const drafts = rows.filter(r=>r.status==='draft');
  const eligible = rows.filter(r=>!['draft','void','written_off'].includes(String(r.status)) && r.email);
  async function handleAction(action:string) {
    if (action === 'void' && !confirm(`Void ${drafts.length} draft invoices?`)) return;
    if (action === 'send' && !confirm(`Email ${eligible.length} eligible invoices to their saved contacts?`)) return;
    setBusy(true);
    try {
      if (action==='print') await printInvoices(rows.map(r=>r.id));
      else if (action==='send') {
        const results = await Promise.allSettled(eligible.map(r=>emailInvoice(r.id,String(r.email))));
        const failed = results.filter(r=>r.status==='rejected');
        toast({title:`${eligible.length-failed.length} sent, ${failed.length} failed`,description:failed[0]?.reason.message,variant:failed.length ? 'destructive':'default'});
      } else {
        await workspace('invoice-status',{ids:drafts.map(r=>r.id),action});
        toast({title:`Updated ${drafts.length} drafts`});
      }
      refresh();
    } catch(err) {toast({title:'Action failed',description:(err as Error).message,variant:'destructive'});}
    finally {setBusy(false);}
  }
  return <>
    <Button variant="outline" size="sm" disabled={busy} onClick={()=>handleAction('print')}>Print / PDF</Button>
    {canWrite('invoices') && <>
      <Button variant="outline" size="sm" disabled={busy || !drafts.length} onClick={()=>handleAction('sent')}>Mark drafts sent</Button>
      <Button variant="outline" size="sm" disabled={busy || !drafts.length} onClick={()=>handleAction('void')}>Void drafts</Button>
      <Button size="sm" disabled={busy || !eligible.length} onClick={()=>handleAction('send')}>{busy?'Working…':`Email (${eligible.length})`}</Button>
    </>}
  </>;
}

export default function Invoices() {
  const { canWrite } = usePermissions();
  return <div className="space-y-5">
    <PageHeader title="Invoices" description="Review drafts, collect balances and follow up on late payments.">
      {canWrite('invoices') && <Button asChild><Link to="/invoices/new"><Plus />New invoice</Link></Button>}
    </PageHeader>
    <RecordTable resource="invoices" initialSort="-issue_date" columns={[
      ['invoice_number','Invoice'],['client','Client'],['issue_date','Issued','date'],['due_date','Due','date'],
      ['total','Total','money'],['amount_paid','Paid','money'],['balance','Balance','money'],['status','Status','badge'],
    ]} filters={{status:{'sent|partially_paid|overdue':'Outstanding',draft:'Draft',sent:'Sent',partially_paid:'Partially paid',overdue:'Overdue',paid:'Paid',void:'Void',written_off:'Written off'}}}
      additionalFilters={['client']} bulk={(rows,refresh)=><InvoiceActions rows={rows} refresh={refresh} />} empty="Create an invoice or start from a job’s billing tab." />
  </div>;
}
