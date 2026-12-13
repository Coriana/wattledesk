import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { format, subMonths } from 'date-fns';
import { ArrowRight, BriefcaseBusiness, CheckCircle2, ChevronRight, CircleAlert, Clock3, FileText, Landmark, Package, RefreshCw, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import CashFlow from '@/components/dashboard/CashFlow';
import QuickLists from '@/components/dashboard/QuickLists';
import { EmptyState, ErrorState, LoadingState, Metric, PageHeader } from '@/components/shared/Workspace';
import { SetupWizard, type SetupDefaults } from '@/components/setup/SetupWizard';
import { useWorkspace } from '@/hooks/useWorkspace';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { useBranding } from '@/contexts/BrandingContext';
import { usePermissions } from '@/contexts/PermissionContext';
import { supabase } from '@/integrations/supabase/client';
import { dayKey, displayDate, humanize } from '@/lib/formatting';
import { cn } from '@/lib/utils';
import type { Monthly } from '@/components/dashboard/CashFlow';
import type { QuickListData } from '@/components/dashboard/QuickLists';
import type { LucideIcon } from 'lucide-react';

interface Snapshot extends QuickListData {
  setup?: SetupDefaults;
  invoices?: { count: number; outstanding: number; overdue: number; late: number };
  received?: Monthly[];
  spent?: Monthly[];
  jobs?: { active: number; ready: number };
  upcoming?: { id: string; name: string; job_number: string; client: string; end_date: string; ready: number }[];
  recurring?: { id: string; name: string; next_invoice_date: string }[];
  stock?: { low: number };
  issues?: { open: number; critical: number };
  banking?: { id: string; name: string; balance: number; unmatched: number }[];
  topJobs?: { id: string; name: string; job_number: string; revenue: number }[];
  activityTypes?: { entity_type: string }[];
  activity?: { id: string; action: string; entity_name: string; entity_type: string; created_at: string; actor: string; system: number }[];
}

function Attention({ count, icon: Icon, title, href, urgent }: { count?: number; icon: LucideIcon; title: string; href: string; urgent?: boolean }) {
  if (!count) return null;
  return <Link to={href} className="flex items-center gap-3 px-5 py-3 hover:bg-muted/60">
    <span className={cn('rounded-lg bg-accent p-2 text-accent-foreground', urgent && 'bg-destructive/10 text-destructive')}><Icon className="size-4" /></span>
    <span className="flex-1 text-[13px] font-medium">{title}</span>
    <span className="money text-sm font-semibold">{count}</span><ChevronRight className="size-4 text-muted-foreground" />
  </Link>;
}

export default function Dashboard() {
  const { user } = useAuth();
  const { permissions, canWrite, canRead } = usePermissions();
  const { formatCurrency, refetch: refreshBrand } = useBranding();
  const { recent } = useWorkspace();
  const { toast } = useToast();
  const [generating, setGenerating] = useState(false);
  const [activityType, setActivityType] = useState('');
  const today = dayKey();
  const { data, error, refetch, isFetching, isPlaceholderData } = useQuery<Snapshot>({
    queryKey: ['today', user.id, permissions, today, activityType],
    // Keep the rest of Today in place while changing the activity filter.
    placeholderData: (previous, query) => query?.queryKey[1] === user.id && query.queryKey[2] === permissions
      ? previous : undefined,
    queryFn: async () => {
      const result = await supabase.functions.invoke('workspace/today', { body: { today, activityType } });
      if (result.error) throw new Error(result.error.message);
      return result.data;
    },
  });
  async function generate() {
    setGenerating(true);
    const result = await supabase.functions.invoke('generate-job-invoices');
    toast({ title: result.error ? 'Invoice generation failed' : 'Recurring invoices', description: result.error?.message || result.data?.message, variant: result.error ? 'destructive' : 'default' });
    setGenerating(false);
    refetch();
  }

  if (error) return <ErrorState message="Could not load your workspace" retry={refetch} />;
  if (!data) return <LoadingState />;
  const { jobs, invoices, received, spent, issues, stock, banking, recurring, activity, upcoming } = data;
  const current = (monthsAgo: number) => received?.find(m => m.month === format(subMonths(new Date(), monthsAgo), 'yyyy-MM'))?.total ?? 0;
  const unmatched = banking?.reduce((n, b) => n + b.unmatched, 0);
  const clear = ![issues?.critical, invoices?.late, jobs?.ready, stock?.low, unmatched].some(Boolean);
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  return <div className="space-y-6">
    {data.setup && canWrite('settings') && <SetupWizard initial={data.setup} onComplete={() => { refreshBrand(); refetch(); }} />}
    <PageHeader label={format(new Date(), 'EEEE, d MMMM yyyy')} title={`${greeting}, ${user.full_name?.split(' ')[0] || user.email.split('@')[0]}`}>
      <Button aria-label="Refresh" size="sm" variant="outline" disabled={isFetching} onClick={() => refetch()}><RefreshCw className={cn(isFetching && 'animate-spin')} /><span className="hidden sm:inline">Refresh</span></Button>
    </PageHeader>
    <section aria-label="Business summary" className="grid grid-cols-2 gap-3 md:grid-cols-[repeat(auto-fit,minmax(168px,1fr))] max-md:[&>:last-child:nth-child(odd)]:col-span-2">
      {invoices && <Metric label="Outstanding" value={formatCurrency(invoices.outstanding)} note={`${invoices.count} awaiting payment`} icon={FileText} href="/invoices?status=sent%7Cpartially_paid%7Coverdue" />}
      {received && <Metric label="Received this month" value={formatCurrency(current(0))} note={`${formatCurrency(current(1))} last month`} icon={Wallet} href="/payments?tab=received" />}
      {invoices && <Metric label="Overdue" value={<span className={cn(invoices.late > 0 && 'text-destructive')}>{formatCurrency(invoices.overdue)}</span>} note={`${invoices.late} past due`} icon={Clock3} href="/invoices?status=overdue" />}
      {jobs && <Metric label="Active jobs" value={jobs.active} note="In progress" icon={BriefcaseBusiness} href="/jobs?status=active" />}
      {issues && <Metric label="Open issues" value={issues.open} note={`${issues.critical} critical`} icon={CircleAlert} href="/issues?status=open%7Cin_progress" />}
    </section>
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.65fr)_minmax(320px,1fr)]">
      <div className="order-2 min-w-0 space-y-5 xl:order-1">
        {(received || spent) && <CashFlow received={received} spent={spent} />}
        <QuickLists data={data} formatCurrency={formatCurrency} />
        {upcoming && <section className="panel">
          <div className="panel-heading"><h2 className="section-title">Active jobs</h2><Link className="quiet-link flex items-center gap-1 text-xs" to="/jobs?status=active">All jobs <ArrowRight className="size-4" /></Link></div>
          {!upcoming.length && <EmptyState title="No active jobs" icon={BriefcaseBusiness}>{canWrite('jobs') && <Link to="/jobs/new" className="quiet-link">Create a job</Link>}</EmptyState>}
          {upcoming.map(job => <div key={job.id} className="flex items-center gap-3 border-t px-5 py-3">
            <Link className="min-w-0 flex-1 hover:text-primary" to={`/jobs/${job.id}`}>
              <div className="truncate font-medium">{job.name}</div><div className="truncate text-xs text-muted-foreground">{job.job_number} · {job.client || 'No client'}</div>
            </Link>
            {Boolean(job.ready) && <Link className="hidden rounded-full bg-accent px-2 py-1 text-xs text-accent-foreground sm:block" to={`/jobs/${job.id}?tab=invoices`}>Ready to bill</Link>}
            <span className="hidden text-xs text-muted-foreground sm:block">{job.end_date && `Due ${displayDate(job.end_date, 'd MMM')}`}</span>
            {canWrite('jobs') && <Button variant="outline" size="sm" asChild><Link to={`/jobs/${job.id}?tab=time&add=time`}>Log time</Link></Button>}
          </div>)}
        </section>}
        {data.topJobs?.length > 0 && <section className="panel">
          <div className="panel-heading">
            <div>
              <h2 className="section-title">Top jobs by revenue</h2>
              <p className="text-xs text-muted-foreground">Active jobs ranked by amount paid on issued invoices</p>
            </div>
            <Link className="quiet-link shrink-0 text-xs" to="/jobs?status=active">All active jobs</Link>
          </div>
          {data.topJobs.map(job => <Link key={job.id} to={`/jobs/${job.id}`} className="flex items-center gap-3 border-t px-5 py-3 hover:bg-muted/60">
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{job.name}</span>
              <span className="block text-xs text-muted-foreground">{job.job_number}</span>
            </span>
            <span className="money text-sm font-medium">{formatCurrency(job.revenue)}</span>
          </Link>)}
        </section>}
        {activity && <section className="panel" aria-busy={isPlaceholderData}>
          <div className="panel-heading flex-wrap gap-2">
            <h2 className="section-title">Recent activity</h2>
            <div className="flex items-center gap-3">
              <label className="sr-only" htmlFor="activity-type">Filter activity by record type</label>
              <select id="activity-type" value={activityType} onChange={e => setActivityType(e.target.value)} className="max-w-40 rounded-md border bg-background px-2 py-1 text-xs">
                <option value="">All records</option>
                {data.activityTypes?.map(type => <option key={type.entity_type} value={type.entity_type}>{humanize(type.entity_type)}</option>)}
              </select>
              <Link className="quiet-link text-xs" to="/activity-log">Activity log</Link>
            </div>
          </div>
          {!activity.length && <EmptyState title="No activity yet" />}
          {activity.map(a => <div key={a.id} className={cn('flex items-center gap-3 border-t px-5 py-3 text-[13px]', isPlaceholderData && 'opacity-50')}>
            <span className="size-1.5 rounded-full bg-primary" />
            <span className="min-w-0 flex-1">
              <span className="block truncate">{humanize(a.action)} · {a.entity_name || humanize(a.entity_type)}</span>
              <span className="block truncate text-xs text-muted-foreground">{a.system ? 'System' : a.actor} · {humanize(a.entity_type)}</span>
            </span>
            <time className="shrink-0 text-xs text-muted-foreground">{displayDate(a.created_at, 'd MMM, HH:mm')}</time>
          </div>)}
        </section>}
      </div>
      <div className="order-1 min-w-0 space-y-5 xl:order-2">
        <section className="panel">
          <div className="panel-heading"><h2 className="section-title">Needs attention</h2></div>
          <div className="divide-y border-t">
            <Attention title="Critical issues" count={issues?.critical} icon={CircleAlert} href="/issues?severity=critical&status=open%7Cin_progress" urgent />
            <Attention title="Overdue invoices" count={invoices?.late} icon={FileText} href="/invoices?status=overdue" urgent />
            <Attention title="Jobs ready to bill" count={jobs?.ready} icon={BriefcaseBusiness} href="/jobs?ready=1" />
            <Attention title="Low stock" count={stock?.low} icon={Package} href="/inventory?status=low_stock" />
            <Attention title="Unmatched transactions" count={unmatched} icon={Landmark} href={`/banking/${banking?.[0]?.id}?tab=reconcile`} />
            {clear && <EmptyState title="You're all caught up" icon={CheckCircle2}>No urgent items to review.</EmptyState>}
          </div>
        </section>
        {recent.length > 0 && <section className="panel pb-2">
          <div className="panel-heading"><h2 className="section-title">Recently viewed</h2></div>
          {recent.slice(0,4).map(r => <Link key={r.href} className="flex items-center gap-2 px-5 py-2 hover:bg-muted" to={r.href}><Clock3 className="size-4 text-muted-foreground" /><span className="truncate">{r.name}</span></Link>)}
        </section>}
        {banking?.length > 0 && <section className="panel">
          <div className="panel-heading"><h2 className="section-title">Bank balances</h2><span className="money font-semibold">{formatCurrency(banking.reduce((n,b) => n+b.balance,0))}</span></div>
          {banking.map(b => <Link className="flex justify-between gap-3 border-t px-5 py-3 hover:bg-muted" key={b.id} to={`/banking/${b.id}`}><span className="truncate">{b.name}</span><span className="money">{formatCurrency(b.balance)}</span></Link>)}
        </section>}
        {recurring && canRead('invoices') && <section className="panel">
          <div className="panel-heading"><h2 className="section-title">Recurring billing</h2></div>
          {recurring.map(r => <Link className="flex justify-between gap-3 border-t px-5 py-3 hover:bg-muted" key={r.id} to={`/jobs/${r.id}`}><span className="truncate">{r.name}</span><span className="shrink-0">{displayDate(r.next_invoice_date)}</span></Link>)}
          {!recurring.length && <p className="px-5 pb-3 text-muted-foreground">No recurring jobs scheduled.</p>}
          {canWrite('invoices') && <div className="border-t p-4"><Button className="w-full" variant="outline" disabled={generating} onClick={generate}><RefreshCw className={cn(generating && 'animate-spin')} />Generate due invoices</Button></div>}
        </section>}
        {canRead('reports') && invoices && <div className="flex flex-wrap gap-3 text-xs">
          <Link to="/reports?report=ar" className="quiet-link">Aged receivables →</Link>
          {jobs && canRead('expenses') && canRead('inventory') && <Link to="/reports?report=jobpl" className="quiet-link">Job profitability →</Link>}
        </div>}
      </div>
    </div>
  </div>;
}
