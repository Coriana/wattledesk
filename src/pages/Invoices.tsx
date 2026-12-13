import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ConfirmDialog';
import RecordTable from '@/components/data-table/RecordTable';
import { PageHeader } from '@/components/shared/Workspace';
import { useToast } from '@/hooks/use-toast';
import { usePermissions } from '@/contexts/PermissionContext';
import { downloadInvoices, emailInvoices } from '@/lib/invoices';
import { workspace } from '@/lib/records';
import type { RecordRow } from '@/components/data-table/RecordTable';

function InvoiceActions({ rows, refresh }: { rows:RecordRow[]; refresh:()=>void }) {
  const { canWrite } = usePermissions();
  const confirm = useConfirm();
  const { toast } = useToast();
  const [busy,setBusy] = useState(false);
  const drafts = rows.filter(r=>r.status==='draft');
  const eligible = rows.filter(r=>!['draft','void','written_off'].includes(String(r.status)));
  async function handleAction(action: 'download' | 'send' | 'sent' | 'void') {
    if (action === 'void' && !await confirm({
      title: `Void ${drafts.length} draft invoice${drafts.length === 1 ? '' : 's'}?`,
      description: 'The selected drafts will be marked void. This cannot be undone.',
      confirmLabel: 'Void drafts', destructive: true,
    })) return;
    if (action === 'send' && !await confirm({
      title: `Email ${eligible.length} invoice${eligible.length === 1 ? '' : 's'}?`,
      description: 'Each invoice will go to the client’s primary contact.',
      confirmLabel: 'Send email',
    })) return;
    setBusy(true);
    try {
      if (action === 'download') {
        await downloadInvoices(rows.map(r => r.id), rows.length === 1 ? String(rows[0].invoice_number) : undefined);
        return;
      }
      if (action === 'send') {
        const { sent, total, failures } = await emailInvoices(eligible.map(r => r.id));
        const details = failures.slice(0, 3).map(failure => `${failure.invoiceNumber}: ${failure.reason}`);
        if (failures.length > 3) details.push(`And ${failures.length - 3} more`);
        toast({
          title: `Sent ${sent} of ${total} invoices`,
          description: details.length ? <span className="whitespace-pre-line">{details.join('\n')}</span> : undefined,
          variant: failures.length ? 'destructive' : 'default',
        });
      } else {
        await workspace('invoice-status',{ids:drafts.map(r=>r.id),action});
        toast({title: action === 'sent' ? `Marked ${drafts.length} drafts as sent` : `Voided ${drafts.length} drafts`});
      }
      refresh();
    } catch(err) {toast({title:'Action failed',description:(err as Error).message,variant:'destructive'});}
    finally {setBusy(false);}
  }
  return <>
    <Button variant="outline" size="sm" disabled={busy} onClick={()=>handleAction('download')}>Download PDF</Button>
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
    <RecordTable resource="invoices" selectionLimit={100} initialSort="-issue_date" columns={[
      ['invoice_number','Invoice'],['client','Client'],['issue_date','Issued','date'],['due_date','Due','date'],
      ['total','Total','money'],['amount_paid','Paid','money'],['balance','Balance','money'],['status','Status','badge'],
    ]} filters={{status:{'sent|partially_paid|overdue':'Outstanding',draft:'Draft',sent:'Sent',partially_paid:'Partially paid',overdue:'Overdue',paid:'Paid',void:'Void',written_off:'Written off'}}}
      additionalFilters={['client']} bulk={(rows,refresh)=><InvoiceActions rows={rows} refresh={refresh} />} empty="Create an invoice or start from a job’s billing tab." />
  </div>;
}
