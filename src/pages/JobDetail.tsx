import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Clock3, FileText, Package, Pencil, Receipt, Wrench } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import JobHistory from '@/components/JobHistory';
import { Equipment, Materials } from '@/components/jobs/Equipment';
import JobForm from '@/components/jobs/JobForm';
import WorkEntries from '@/components/jobs/WorkEntries';
import { EmptyState, ErrorState, LoadingState, Metric, PageHeader, StatusBadge } from '@/components/shared/Workspace';
import { useJob } from '@/hooks/useJob';
import { useWorkspace } from '@/hooks/useWorkspace';
import { useBranding } from '@/contexts/BrandingContext';
import { usePermissions } from '@/contexts/PermissionContext';
import { displayDate } from '@/lib/formatting';

export default function JobDetail() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { formatCurrency } = useBranding();
  const { canRead, canWrite } = usePermissions();
  const { data, error, refetch } = useJob(id);
  const { back } = useWorkspace(data?.job?.name);
  const tab = params.get('tab') || 'overview';
  const add = params.has('add');
  function select(tab:string, add = false) {
    setParams(add ? {tab,add:tab} : {tab}, {replace:true,state:{from:back}});
  }
  function refresh() {
    select(tab);
    refetch();
  }
  if (error) return <ErrorState message={error.message} retry={refetch} />;
  if (!data) return <LoadingState />;
  const { job, clients, time, expenses, invoices, materials, equipment } = data;
  const writable = canWrite('jobs');
  if (!job || (tab === 'edit' && writable)) return <JobForm data={data}
    cancel={() => job ? select('overview') : navigate(back)} saved={() => {refetch();select('overview');}} />;
  const client = clients.find(c => c.id === job.client_id);
  const issued = invoices.filter(i => !['draft','void'].includes(i.status));
  const invoiced = issued.reduce((n,i) => n+i.total,0);
  const received = issued.reduce((n,i) => n+i.amount_paid,0);
  const balance = issued.filter(i => ['sent','partially_paid','overdue'].includes(i.status)).reduce((n,i) => n+i.total-i.amount_paid,0);
  const work = [
    ...time.filter(t => t.is_billable && !t.billed).map(t => ({ label:`${t.hours} h · ${t.description || 'Labour'}`,date:t.date,amount:t.hours*(t.rate_override ?? job.hourly_rate ?? 0) })),
    ...expenses.filter(e => e.is_billable && !e.billed).map(e => ({ label:e.description, date:e.date,amount:e.amount })),
  ];
  const unbilled = work.reduce((n,e) => n+e.amount,0);
  const used = issued.reduce((n,i) => n+i.subtotal,0);
  const budgetPercent = job.budget > 0 ? Math.round(used / job.budget * 100) : 0;
  const progress = Math.min(100, Math.max(0, budgetPercent));
  const canBill = canWrite('invoices') && !!job.client_id;
  const billing = <section className="panel">
    <div className="panel-heading">
      <div><h2 className="section-title">Ready to bill</h2>
        <p className="text-xs text-muted-foreground">{work.length} unbilled entries · {formatCurrency(unbilled)} before tax</p></div>
      {canBill && <Button size="sm" asChild><Link to={`/invoices/new?job=${job.id}&client=${job.client_id}`}><FileText />{work.length ? 'Review & invoice' : 'Create invoice'}</Link></Button>}
    </div>
    {!job.client_id && <p className="px-5 pb-4 text-warning">Choose a client in job details before invoicing.</p>}
    {work.slice(0,tab==='overview' ? 3 : work.length).map((e,i) => <div className="flex gap-3 border-t px-5 py-3" key={i}>
      <span className="min-w-0 flex-1 break-words">{e.label}<span className="block text-xs text-muted-foreground">{displayDate(e.date)}</span></span><span className="money">{formatCurrency(e.amount)}</span>
    </div>)}
    {tab === 'overview' && <button onClick={() => select('invoices')} className="quiet-link flex items-center gap-2 border-t px-5 py-3 text-xs">Billing history <ArrowRight className="size-4" /></button>}
  </section>;
  return <div className="space-y-5">
    <Link className="quiet-link inline-flex items-center gap-1 text-xs" to={back}><ArrowLeft className="size-4" />Jobs</Link>
    <PageHeader title={job.name} label={job.job_number} description={<div className="flex flex-wrap items-center gap-2">
      <StatusBadge value={job.status} />{client && <Link className="quiet-link" to={`/clients/${client.id}`}>{client.name}</Link>}{job.end_date && ` · Due ${displayDate(job.end_date)}`}
    </div>}>
      {writable && <Button variant="outline" onClick={() => select('edit')}><Pencil />Edit job</Button>}
      {writable && tab !== 'time' && <Button onClick={() => select('time',true)}><Clock3 />Log time</Button>}
    </PageHeader>
    {tab === 'overview' && <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Metric label="Budget" value={job.budget == null ? '—' : formatCurrency(job.budget)} />
      {canRead('invoices') && <>
        <Metric label="Invoiced" value={formatCurrency(invoiced)} />
        <Metric label="Received" value={formatCurrency(received)} />
        <Metric label="Outstanding" value={formatCurrency(balance)} />
      </>}
    </div>}
    <Tabs value={tab} onValueChange={tab => select(tab)}>
      <TabsList>
        <TabsTrigger value="overview">Overview</TabsTrigger>
        <TabsTrigger value="time">Time</TabsTrigger>
        {canRead('expenses') && <TabsTrigger value="expenses">Expenses</TabsTrigger>}
        {canRead('inventory') && <TabsTrigger value="inventory">Materials</TabsTrigger>}
        {canRead('assets') && <TabsTrigger value="assets">Equipment</TabsTrigger>}
        {canRead('invoices') && <TabsTrigger value="invoices">Billing</TabsTrigger>}
        <TabsTrigger value="history">History</TabsTrigger>
      </TabsList>
      <TabsContent value="overview" className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(300px,1fr)]">
        <div className="min-w-0 space-y-4">
          <section className="panel">
            <div className="panel-heading"><h2 className="section-title">Work summary</h2></div>
            {[
              {title:'Time',icon:Clock3,key:'time',permission:'jobs',value:`${time.reduce((n,t) => n+t.hours,0)} h · ${time.filter(t => t.is_billable).reduce((n,t)=>n+t.hours,0)} billable`},
              {title:'Expenses',icon:Receipt,key:'expenses',permission:'expenses',value:formatCurrency(expenses.reduce((n,e)=>n+e.amount,0))},
              {title:'Materials',icon:Package,key:'inventory',permission:'inventory',value:`${materials.reduce((n,m)=>n+Math.abs(m.quantity),0)} used`},
              {title:'Equipment',icon:Wrench,key:'assets',permission:'assets',value:`${equipment.filter(e=>e.is_active).length} rented`},
            ].filter(row => canRead(row.permission)).map(row => <div key={row.key} className="flex flex-wrap items-center gap-3 border-t px-5 py-3">
              <row.icon className="size-4 text-muted-foreground" />
              <button className="mr-auto font-medium hover:text-primary" onClick={() => select(row.key)}>{row.title}</button>
              <span className="text-[13px] text-muted-foreground">{row.value}</span>
              {writable && canWrite(row.permission) && <Button size="sm" variant="outline" aria-label={`Add ${row.title}`} onClick={() => select(row.key,true)}>+ Add</Button>}
            </div>)}
          </section>
          {canRead('invoices') && billing}
        </div>
        <section className="panel space-y-4 p-5">
          <h2 className="section-title">Job details</h2>
          {job.description && <p className="whitespace-pre-wrap break-words text-muted-foreground">{job.description}</p>}
          <dl className="grid grid-cols-2 gap-3 text-sm [&>dt]:text-muted-foreground">
            <dt>Start date</dt><dd>{displayDate(job.start_date)}</dd>
            <dt>End date</dt><dd>{displayDate(job.end_date)}</dd>
            <dt>Hourly rate</dt><dd>{formatCurrency(job.hourly_rate)}</dd>
            {job.location_id && canRead('locations') && <><dt>Location</dt><dd><Link className="quiet-link" to={`/locations/${job.location_id}`}>Open site →</Link></dd></>}
            {Boolean(job.is_recurring) && <><dt>Monthly rate</dt><dd>{formatCurrency(job.recurring_rate)}</dd><dt>Next billing</dt><dd>{displayDate(job.next_invoice_date)}</dd></>}
          </dl>
          {job.budget > 0 && canRead('invoices') && <div className="space-y-2 border-t pt-4"><div>{budgetPercent}% of budget invoiced</div>
            <Progress aria-label="Budget invoiced" aria-valuenow={progress} aria-valuetext={`${budgetPercent}%`} value={progress} className="h-2" />
            <p className="text-xs text-muted-foreground">{formatCurrency(used)} before tax</p></div>}
          {data.margin && <div className="space-y-1 border-t pt-4">
            <div className="flex justify-between gap-2"><span>Estimated profit</span><strong>{formatCurrency(data.margin.profit)}</strong></div>
            {data.margin.uncosted_hours>0 && <p className="text-xs text-warning">{data.margin.uncosted_hours} h without a labour cost rate</p>}
            <Link className="quiet-link block" to={`/reports?report=jobpl&job=${id}`}>Review profitability →</Link>
          </div>}
        </section>
      </TabsContent>
      <TabsContent value="time"><WorkEntries time data={data} add={add} refresh={refresh} /></TabsContent>
      {canRead('expenses') && <TabsContent value="expenses"><WorkEntries time={false} data={data} add={add} refresh={refresh} /></TabsContent>}
      {canRead('inventory') && <TabsContent value="inventory"><Materials data={data} add={add} refresh={refresh} /></TabsContent>}
      {canRead('assets') && <TabsContent value="assets"><Equipment data={data} add={add} refresh={refresh} /></TabsContent>}
      {canRead('invoices') && <TabsContent value="invoices" className="space-y-4">
        {billing}
        <section className="panel"><div className="panel-heading"><h2 className="section-title">Invoices</h2></div>
          {!invoices.length && <EmptyState title="No invoices yet" />}
          {invoices.map(i => <Link className="flex flex-wrap items-center gap-3 border-t px-5 py-3 hover:bg-muted" key={i.id} to={`/invoices/${i.id}`}>
            <span className="flex-1 font-medium">{i.invoice_number}<span className="block text-xs font-normal text-muted-foreground">Due {displayDate(i.due_date)}</span></span><StatusBadge value={i.status} />{formatCurrency(i.total)}
          </Link>)}
        </section>
      </TabsContent>}
      <TabsContent value="history"><JobHistory jobId={id} /></TabsContent>
    </Tabs>
  </div>;
}
