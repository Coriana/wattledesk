import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Pencil, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { ConfirmDelete, Field } from '@/components/shared/Editor';
import { EmptyState, StatusBadge } from '@/components/shared/Workspace';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { useBranding } from '@/contexts/BrandingContext';
import { usePermissions } from '@/contexts/PermissionContext';
import { supabase } from '@/integrations/supabase/client';
import { unwrap } from '@/lib/records';
import { dayKey, displayDate } from '@/lib/formatting';
import type { JobWorkspace } from '@/hooks/useJob';

type Entry = { id?:string; date:string; amount?:number; hours?:number; description:string; category?:string; is_billable:boolean };
export default function WorkEntries({ data, time, add, refresh }: { data:JobWorkspace; time:boolean; add:boolean; refresh:()=>void }) {
  const { user } = useAuth();
  const { canWrite } = usePermissions();
  const { formatCurrency } = useBranding();
  const { toast } = useToast();
  const { job, clients, settings } = data;
  const client = clients.find(c => c.id === job.client_id);
  const key = time ? 'default_billable_time' : 'default_billable_expenses';
  const fresh: Entry = { date:dayKey(), description:'', is_billable:Boolean(client?.[key] ?? settings[key]) };
  const [entry, setEntry] = useState<Entry>(add ? fresh : null);
  const table = time ? 'timesheets' : 'expenses';
  const writable = canWrite(time ? 'jobs' : 'expenses');
  const save = useMutation({
    mutationFn: async (removeId?:string) => {
      if (removeId) return unwrap(await supabase.from(table).delete().eq('id',removeId));
      const { date, description, category, hours, amount, is_billable } = entry;
      const row = { date, description, is_billable, category, ...(time ? { hours } : { amount }) };
      unwrap(await (entry.id ? supabase.from(table).update(row).eq('id',entry.id) : supabase.from(table).insert({...row,job_id:job.id,user_id:user.id})));
    },
    onSuccess: (_,removed) => { toast({title:removed ? 'Entry removed' : time ? 'Time logged' : 'Expense saved'});setEntry(null);refresh(); },
    onError: err => toast({title:'Could not update entry',description:err.message,variant:'destructive'}),
  });
  const list = time ? data.time : data.expenses;
  const label = time ? 'Log time' : 'Add expense';
  return <section className="panel">
    <div className="panel-heading"><h2 className="section-title">{time ? 'Time entries' : 'Expenses'}</h2>
      {writable && !entry && <Button variant="outline" size="sm" onClick={() => setEntry(fresh)}><Plus />{label}</Button>}
    </div>
    {entry && writable && <form className="space-y-4 border-t bg-muted/30 p-5" onSubmit={e => {e.preventDefault();save.mutate(undefined);}}>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field type="date" label="Date" required value={entry.date} onChange={e => setEntry({...entry,date:e.target.value})} />
        <Field type="number" id={time ? 'hours' : 'amount'} autoFocus label={time ? 'Hours' : 'Amount'} required step="0.01" min="0.01" value={(time ? entry.hours : entry.amount) ?? ''} onChange={e => setEntry({...entry,[time ? 'hours' : 'amount']:e.target.value ? Number(e.target.value) : undefined})} />
        <Field label="Category" value={entry.category || ''} onChange={e => setEntry({...entry,category:e.target.value})} />
      </div>
      <Field label="Description" id="entry-description" required={!time} value={entry.description || ''} onChange={e => setEntry({...entry,description:e.target.value})} />
      <div className="flex flex-wrap items-center gap-3">
        <label className="mr-auto flex items-center gap-2"><Switch checked={Boolean(entry.is_billable)} onCheckedChange={is_billable => setEntry({...entry,is_billable})} />Billable</label>
        <Button type="button" variant="outline" onClick={() => setEntry(null)}>Cancel</Button>
        <Button disabled={save.isPending}>{entry.id ? 'Save changes' : label}</Button>
      </div>
    </form>}
    {!list.length && !entry && <EmptyState title={`No ${time ? 'time entries' : 'expenses'} yet`} />}
    {list.map(row => <div key={row.id} className="flex flex-wrap items-center gap-3 border-t px-5 py-3">
      <div className="min-w-32 flex-1"><div className="font-medium">{row.description || 'Time entry'}</div>
        <span className="text-xs text-muted-foreground">{displayDate(row.date)} · {'full_name' in row ? row.full_name : row.category || 'Expense'}</span></div>
      <StatusBadge value={row.billed ? 'invoiced' : row.is_billable ? 'billable' : 'non_billable'} />
      <span className="money font-medium">{'hours' in row ? `${row.hours} h` : formatCurrency(row.amount)}</span>
      {writable && !row.billed && !('purchase_id' in row && row.purchase_id) && <div className="flex">
        <Button aria-label="Edit entry" variant="ghost" size="icon" onClick={() => setEntry(row)}><Pencil /></Button>
        <ConfirmDelete title="Remove entry?" description="This removes the entry from this job and its billable work." onConfirm={() => save.mutate(row.id)} />
      </div>}
    </div>)}
  </section>;
}
