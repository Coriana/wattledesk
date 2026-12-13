import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import LocationSelector from '@/components/LocationSelector';
import { ConfirmDelete, Field, Picker, SaveBar } from '@/components/shared/Editor';
import { PageHeader } from '@/components/shared/Workspace';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { usePermissions } from '@/contexts/PermissionContext';
import { supabase } from '@/integrations/supabase/client';
import { unwrap } from '@/lib/records';
import { humanize } from '@/lib/formatting';
import type { JobWorkspace } from '@/hooks/useJob';
import type { Tables } from '@/integrations/supabase/types';

export default function JobForm({ data, cancel, saved }: { data: JobWorkspace; cancel: () => void; saved: () => void }) {
  const { job, settings, clients, trading } = data;
  const [params] = useSearchParams();
  const client = clients.find(c => c.id === params.get('client'));
  const { user } = useAuth();
  const { canRead } = usePermissions();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [changes, setChanges] = useState<Partial<Tables<'jobs'>>>({});
  const defaults: Partial<Tables<'jobs'>> = {
    name:'', job_number:data.number, client_id:client?.id ?? null, location_id:client?.location_id ?? null, status:'prospect',
    hourly_rate:settings.default_hourly_rate, trading_name_id:trading.find(t => t.is_default)?.id ?? null,
    billing_day:1, invoice_lead_days:7, is_recurring:false,
  };
  const form = { ...(job || defaults), ...changes };
  const save = useMutation({
    mutationFn: async (remove: boolean) => {
      if (remove) {
        unwrap(await supabase.from('jobs').delete().eq('id',job.id));
        navigate('/jobs');
      } else if (job) {
        unwrap(await supabase.from('jobs').update(changes).eq('id',job.id));
        saved();
      } else {
        const job_number = form.job_number === data.number
          ? unwrap(await supabase.functions.invoke('allocate-job-number')).job_number
          : form.job_number.trim();
        const row = unwrap(await supabase.from('jobs').insert({ ...form, job_number, created_by:user.id }).select().single());
        navigate(`/jobs/${row.id}`, {replace:true});
      }
    },
    onSuccess: (_,remove) => toast({ title:remove ? 'Job deleted' : 'Job saved' }),
    onError: err => toast({ title:'Could not update job',description:err.message,variant:'destructive' }),
  });
  return <form className="space-y-5" onSubmit={e => {e.preventDefault();save.mutate(false);}}>
    <PageHeader title={job ? `Edit ${job.name}` : 'New job'} />
    <div className="grid items-start gap-5 md:grid-cols-2">
      <section className="panel space-y-4 p-5">
        <h2 className="section-title">Job information</h2>
        <Field label="Job name" id="name" value={form.name} required pattern=".*\S.*" onChange={e => setChanges({...changes,name:e.target.value})} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Job number" id="job_number" value={form.job_number} required onChange={e => setChanges({...changes,job_number:e.target.value})} />
          <label className="grid gap-2 font-medium">Status<select id="status" className="h-10 rounded-lg border border-input bg-background px-3 font-normal" value={form.status} onChange={e => setChanges({...changes,status:e.target.value as Tables<'jobs'>['status']})}>
            {['prospect','active','on_hold','complete','archived'].map(status => <option key={status} value={status}>{humanize(status)}</option>)}
          </select></label>
        </div>
        {canRead('clients') && <Picker label="Client" options={clients} value={form.client_id} onChange={client_id => setChanges({...changes, client_id, location_id:clients.find(c => c.id === client_id)?.location_id || null})} />}
        {canRead('locations') && <LocationSelector value={form.location_id} onChange={location_id => setChanges({...changes,location_id})} />}
        <label className="block space-y-2">Scope of work<Textarea rows={4} value={form.description || ''} onChange={e => setChanges({...changes,description:e.target.value})} /></label>
      </section>
      <section className="panel space-y-4 p-5">
        <h2 className="section-title">Schedule & billing</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Start date" type="date" value={form.start_date || ''} onChange={e => setChanges({...changes,start_date:e.target.value || null})} />
          <Field label="End date" type="date" min={form.start_date || undefined} value={form.end_date || ''} onChange={e => setChanges({...changes,end_date:e.target.value || null})} />
          <Field label="Budget" id="budget" type="number" min={0} step=".01" value={form.budget ?? ''} onChange={e => setChanges({...changes,budget:e.target.value ? Number(e.target.value) : null})} />
          <Field label="Hourly rate" type="number" min={0} step=".01" value={form.hourly_rate ?? ''} onChange={e => setChanges({...changes,hourly_rate:e.target.value ? Number(e.target.value) : null})} />
        </div>
        {!!trading.length && <Picker label="Trading name" value={form.trading_name_id} options={trading} onChange={trading_name_id => setChanges({...changes,trading_name_id})} />}
        <label className="flex items-center justify-between border-t pt-4 font-medium">Recurring billing<Switch checked={Boolean(form.is_recurring)} onCheckedChange={is_recurring => setChanges({...changes,is_recurring})} /></label>
        {Boolean(form.is_recurring) && <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Monthly rate" type="number" required min={0} step=".01" value={form.recurring_rate ?? ''} onChange={e => setChanges({...changes,recurring_rate:Number(e.target.value)})} />
          <Field label="Next invoice date" type="date" required value={form.next_invoice_date || ''} onChange={e => setChanges({...changes,next_invoice_date:e.target.value})} />
          <Field label="Billing day" type="number" min={1} max={28} required value={form.billing_day ?? 1} onChange={e => setChanges({...changes,billing_day:Number(e.target.value)})} />
          <Field label="Invoice lead days" type="number" min={0} max={30} required value={form.invoice_lead_days ?? 7} onChange={e => setChanges({...changes,invoice_lead_days:Number(e.target.value)})} />
        </div>}
      </section>
    </div>
    <SaveBar pending={save.isPending} dirty={!!Object.keys(changes).length} cancel={cancel} label="Save job">
      {job && ![data.invoices,data.expenses,data.materials,data.equipment,data.time].some(rows => rows.length) && <ConfirmDelete title="Delete job?" description="This permanently removes the empty job. Archive a job to retain its history." onConfirm={() => save.mutate(true)} />}
    </SaveBar>
  </form>;
}
