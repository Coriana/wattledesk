import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, FileText, Pencil, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import AffiliatedContacts from '@/components/AffiliatedContacts';
import LocationSelector from '@/components/LocationSelector';
import PrimaryContactSelector from '@/components/PrimaryContactSelector';
import { ConfirmDelete, Field, SaveBar } from '@/components/shared/Editor';
import { EmptyState, ErrorState, LoadingState, Metric, PageHeader, StatusBadge } from '@/components/shared/Workspace';
import { useToast } from '@/hooks/use-toast';
import { useWorkspace } from '@/hooks/useWorkspace';
import { useAuth } from '@/contexts/AuthContext';
import { useBranding } from '@/contexts/BrandingContext';
import { usePermissions } from '@/contexts/PermissionContext';
import { supabase } from '@/integrations/supabase/client';
import { displayDate } from '@/lib/formatting';
import { unwrap } from '@/lib/records';
import type { Tables } from '@/integrations/supabase/types';

type Client = Tables<'clients'>;

export default function ClientDetail() {
  const { id } = useParams();
  return <ClientRecord key={id} id={id} />;
}

function ClientRecord({ id }: { id: string }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const { formatCurrency } = useBranding();
  const { canRead, canWrite } = usePermissions();
  const [params, setParams] = useSearchParams();
  const [changes, setChanges] = useState<Partial<Client>>({});
  const [saving, setSaving] = useState(false);
  const isNew = id === 'new';
  const writable = canWrite('clients');
  const editing = writable && (isNew || params.has('edit'));
  const { data, error, refetch } = useQuery({
    queryKey: ['client', user.id, id],
    gcTime:0,
    refetchOnWindowFocus: !editing,
    refetchOnReconnect: !editing,
    enabled: !isNew || writable,
    queryFn: async () => {
      const client: Partial<Client> = isNew ? { is_active:true, default_billable_time:true, default_billable_expenses:true,
        payment_terms: unwrap(await supabase.from('company_settings').select('default_payment_terms').limit(1).single()).default_payment_terms }
        : unwrap(await supabase.from('clients').select('*').eq('id', id).single());
      async function related<T>(table: string, key = 'client_id', values = [id], resource = table): Promise<T[]> {
        if (isNew || !canRead(resource) || !values.length) return [];
        return unwrap(await supabase.from(table).select('*').in(key, values).order('created_at', { ascending: false }));
      }
      const [jobs, invoices, issues, locations] = await Promise.all([
        related<Tables<'jobs'>>('jobs'), related<Tables<'invoices'>>('invoices'),
        related<Tables<'issues'>>('issues'), related<Tables<'locations'>>('locations','id',client.location_id ? [client.location_id] : []),
      ]);
      const payments = await related<Tables<'payments'>>('payments','invoice_id', invoices.map(i => i.id));
      return { client, jobs, invoices, issues, locations, payments };
    },
  });
  const { back } = useWorkspace(data?.client.name);
  if (isNew && !writable) return <p className="text-muted-foreground">You do not have permission to create clients.</p>;
  if (error) return <ErrorState message="Could not open client" retry={refetch} />;
  if (!data) return <LoadingState />;
  const { jobs, invoices, issues, locations, payments } = data;
  const client = { ...data.client, ...changes };
  const issued = invoices.filter(i => !['draft','void'].includes(i.status));
  const balance = issued.filter(i => ['sent','overdue','partially_paid'].includes(i.status)).reduce((n,i) => n + i.total - i.amount_paid, 0);
  const activity = [
    ...jobs.map(j => ({ date:j.created_at, label:`Job created · ${j.name}`, href:`/jobs/${j.id}` })),
    ...invoices.map(i => ({ date:i.created_at, label:`Invoice created · ${i.invoice_number}`, href:`/invoices/${i.id}` })),
    ...payments.map(p => ({ date:p.created_at, label:`Payment · ${formatCurrency(p.amount)}`, href:`/invoices/${p.invoice_id}` })),
    ...issues.map(i => ({ date:i.created_at, label:`Issue logged · ${i.title}`, href:`/issues/${i.id}` })),
  ].sort((a,b) => b.date.localeCompare(a.date));
  function cancel() {
    setChanges({});
    if (isNew) navigate(back); else setParams({ tab: params.get('tab') || 'overview' }, { replace: true, state: { from: back } });
  }
  async function handleSave(remove = false) {
    setSaving(true);
    try {
      if (remove) {
        unwrap(await supabase.from('clients').delete().eq('id',id));
        navigate(back);
      } else if (isNew) {
        const row = unwrap(await supabase.from('clients').insert({ ...client, name: client.name.trim(), user_id:user.id }).select().single());
        navigate(`/clients/${row.id}`, { replace: true, state: { from: back } });
      } else {
        if (Object.keys(changes).length) unwrap(await supabase.from('clients').update(changes).eq('id',id));
        await refetch();
        cancel();
      }
      void queryClient.invalidateQueries({
        predicate: ({ queryKey }) => queryKey[0] === 'list' && (queryKey[2] as { resource?: string })?.resource === 'clients',
      });
      toast({ title:remove ? 'Client deleted' : 'Client saved' });
    } catch (err) {
      toast({ title:'Could not update client', description:(err as Error).message, variant:'destructive' });
    } finally { setSaving(false); }
  }
  if (editing) return <form className="space-y-5" onSubmit={e => { e.preventDefault(); handleSave(); }}>
    <PageHeader title={isNew ? 'New client' : `Edit ${data.client.name}`} />
    <div className="grid items-start gap-5 md:grid-cols-2">
      <section className="panel space-y-4 p-5">
        <h2 className="section-title">Company</h2>
        <Field label="Client name" id="name" required pattern=".*\S.*" value={client.name ?? ''} onChange={e => setChanges({ ...changes,name:e.target.value })} />
        <Field label="Trading name" value={client.trading_name ?? ''} onChange={e => setChanges({ ...changes,trading_name:e.target.value })} />
        <div className="grid grid-cols-2 gap-3">
          <Field label="ABN" value={client.abn ?? ''} onChange={e => setChanges({ ...changes,abn:e.target.value })} />
          <Field label="ACN" value={client.acn ?? ''} onChange={e => setChanges({ ...changes,acn:e.target.value })} />
        </div>
        {canRead('locations') && <LocationSelector value={client.location_id} onChange={location_id => setChanges({ ...changes,location_id })} />}
        <label className="block space-y-2">Billing address<Textarea value={client.billing_address || ''} onChange={e => setChanges({ ...changes,billing_address:e.target.value })} /></label>
        <label className="block space-y-2">Internal notes<Textarea value={client.notes || ''} onChange={e => setChanges({ ...changes,notes:e.target.value })} /></label>
      </section>
      <section className="panel space-y-4 p-5">
        <h2 className="section-title">Billing preferences</h2>
        <Field label="Payment terms (days)" min="0" type="number" required value={client.payment_terms ?? ''} onChange={e => setChanges({ ...changes,payment_terms:e.target.value === '' ? null : Number(e.target.value) })} />
        {(['is_active','default_billable_time','default_billable_expenses'] as const).map((field,i) => <label className="flex items-center justify-between gap-3" key={field}>
          {['Active client','Bill time by default','Bill expenses by default'][i]}<Switch checked={Boolean(client[field])} onCheckedChange={v => setChanges({ ...changes,[field]:v })} />
        </label>)}
        {isNew && <p className="text-sm text-muted-foreground">Save the client first, then add or link people from its Contacts tab.</p>}
      </section>
    </div>
    <SaveBar pending={saving} dirty={!!Object.keys(changes).length} cancel={cancel} label="Save client">
      {!isNew && <ConfirmDelete title="Delete client?" description="This removes the client and its affiliations. People remain in Contacts. Mark clients linked to work or invoices inactive to keep their history." onConfirm={() => handleSave(true)} />}
    </SaveBar>
  </form>;

  return <div className="space-y-5">
    <Link className="quiet-link inline-flex items-center gap-1 text-xs" to={back}><ArrowLeft className="size-4" />Clients</Link>
    <PageHeader title={client.name} description={<div className="flex items-center gap-3"><StatusBadge value={client.is_active ? 'active' : 'inactive'} />{client.trading_name}</div>}>
      {writable && <Button variant="outline" onClick={() => {
        const next = new URLSearchParams(params);
        next.set('edit', '1');
        setParams(next, { state: { from: back } });
      }}><Pencil />Edit</Button>}
      {canWrite('invoices') && <Button variant="outline" asChild><Link to={`/invoices/new?client=${id}`}><FileText />New invoice</Link></Button>}
      {canWrite('jobs') && <Button asChild><Link to={`/jobs/new?client=${id}`}><Plus />New job</Link></Button>}
    </PageHeader>
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {canRead('invoices') && <><Metric label="Outstanding" value={formatCurrency(balance)} /><Metric label="Total invoiced" value={formatCurrency(issued.reduce((n,i)=>n+i.total,0))} /></>}
      {canRead('jobs') && <Metric label="Active jobs" value={jobs.filter(j => j.status === 'active').length} />}
      {canRead('payments') && canRead('invoices') && <Metric label="Last payment" value={displayDate(payments.map(p => p.date).sort().pop())} />}
    </div>
    <Tabs value={params.get('tab') || 'overview'} onValueChange={tab => setParams({ tab }, { replace: true, state: { from: back } })}>
      <TabsList>
        <TabsTrigger value="overview">Overview</TabsTrigger>
        <TabsTrigger value="contacts">Contacts</TabsTrigger>
        {canRead('jobs') && <TabsTrigger value="jobs">Jobs ({jobs.length})</TabsTrigger>}
        {canRead('invoices') && <TabsTrigger value="invoices">Billing ({invoices.length})</TabsTrigger>}
        {canRead('issues') && <TabsTrigger value="issues">Issues ({issues.length})</TabsTrigger>}
        <TabsTrigger value="activity">Activity</TabsTrigger>
      </TabsList>
      <TabsContent value="overview" className="grid gap-4 md:grid-cols-2">
        <section className="panel space-y-3 p-5">
          <PrimaryContactSelector entityType="client" entityId={id} fields={client} />
          <h2 className="section-title border-t pt-4">Billing & location</h2>
          <p>{client.payment_terms ?? 'Default'} day terms · ABN {client.abn || '—'} · ACN {client.acn || '—'}</p>
          <p className="whitespace-pre-wrap">{client.billing_address}</p>
          {locations.map(l => <Link key={l.id} className="quiet-link" to={`/locations/${l.id}`}>{l.name} →</Link>)}
          {client.notes && <p className="whitespace-pre-wrap border-t pt-3">{client.notes}</p>}
        </section>
        <section className="panel p-5"><h2 className="section-title mb-2">Latest activity</h2><Timeline entries={activity.slice(0,6)} /></section>
      </TabsContent>
      <TabsContent value="contacts"><AffiliatedContacts entityType="client" entityId={id} /></TabsContent>
      <TabsContent value="jobs" className="panel divide-y">
        {!jobs.length && <EmptyState title="No jobs yet" />}
        {jobs.map(j => <Link key={j.id} to={`/jobs/${j.id}`} className="flex items-center gap-3 p-4 hover:bg-muted"><span className="flex-1">{j.job_number} · {j.name}</span><StatusBadge value={j.status} /></Link>)}
      </TabsContent>
      <TabsContent value="invoices" className="panel divide-y">
        {!invoices.length && <EmptyState title="No invoices yet" />}
        {invoices.map(i => <Link to={`/invoices/${i.id}`} key={i.id} className="flex flex-wrap items-center gap-3 p-4 hover:bg-muted">
          <span className="flex-1">{i.invoice_number} · {displayDate(i.issue_date)}</span><StatusBadge value={i.status} />{formatCurrency(i.total)}
        </Link>)}
        {payments.length > 0 && <><h2 className="section-title p-4">Payments</h2>{payments.map(p => <Link className="block p-4 hover:bg-muted" key={p.id} to={`/invoices/${p.invoice_id}`}>{displayDate(p.date)} · {formatCurrency(p.amount)} · {p.method}</Link>)}</>}
      </TabsContent>
      <TabsContent value="issues" className="panel divide-y">
        {!issues.length && <EmptyState title="No issues" />}
        {issues.map(i => <Link to={`/issues/${i.id}`} className="flex justify-between gap-2 p-4 hover:bg-muted" key={i.id}>{i.title}<StatusBadge value={i.status} /></Link>)}
      </TabsContent>
      <TabsContent value="activity" className="panel px-5"><Timeline entries={activity} /></TabsContent>
    </Tabs>
  </div>;
}

function Timeline({ entries }: { entries: { label:string; date:string; href:string }[] }) {
  return entries.length ? <div className="divide-y">{entries.map((a,i) => <Link key={i} to={a.href} className="flex flex-wrap justify-between gap-2 py-3 hover:text-primary">
    <span>{a.label}</span><time className="text-xs text-muted-foreground">{displayDate(a.date)}</time>
  </Link>)}</div> : <EmptyState title="No activity yet" />;
}
