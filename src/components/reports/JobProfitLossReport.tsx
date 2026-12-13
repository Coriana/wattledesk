import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, LoadingState, Metric, StatusBadge } from '@/components/shared/Workspace';
import { useAuth } from '@/contexts/AuthContext';
import { useBranding } from '@/contexts/BrandingContext';
import { usePermissions } from '@/contexts/PermissionContext';
import { downloadCsv } from '@/lib/csv';
import { workspace } from '@/lib/records';
import { cn } from '@/lib/utils';

type JobMargin = {
  id: string;
  job_number: string;
  name: string;
  client_name: string | null;
  status: string | null;
  income: number;
  bad_debt: number;
  labour: number;
  materials: number;
  expenses: number;
  purchases: number | null;
  profit: number;
  uncosted_hours: number;
};

const columns = [
  ['income', 'Invoiced'],
  ['bad_debt', 'Written off'],
  ['labour', 'Labour'],
  ['expenses', 'Expenses'],
  ['purchases', 'Purchases'],
  ['materials', 'Materials'],
  ['profit', 'Profit'],
] as const;

const round2 = (value: number) => Math.round(value * 100) / 100;
const margin = (job: JobMargin) => job.income ? 100 * job.profit / job.income : null;

export default function JobProfitLossReport() {
  const [params] = useSearchParams();
  const { user } = useAuth();
  const { canRead } = usePermissions();
  const canReadClients = canRead('clients');
  const canReadPurchases = canRead('purchases');
  const id = params.get('job');
  const { formatCurrency: money } = useBranding();
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ['profitability', user?.id, id, canReadClients, canReadPurchases],
    queryFn: () => workspace<JobMargin[]>('profitability', { id }),
    enabled: Boolean(user),
    retry: false,
  });

  if (error) return <ErrorState message={`Could not load job profitability: ${error.message}`} retry={() => void refetch()} />;
  if (!data) return <LoadingState />;

  const sum = (key: typeof columns[number][0] | 'uncosted_hours') => data.reduce((total, job) => total + (job[key] ?? 0), 0);
  const uncostedHours = sum('uncosted_hours');
  const clientName = (job: JobMargin) => canReadClients ? job.client_name || 'No Client' : null;

  function handleExportCsv() {
    downloadCsv(
      'job-profit-loss.csv',
      ['Job Number', 'Job Name', 'Client', 'Status', ...columns.map(([, label]) => label), 'Margin %', 'Uncosted Hours'],
      data.map(job => {
        const percent = margin(job);
        return [
          job.job_number, job.name, clientName(job), job.status,
          ...columns.map(([key]) => job[key] == null ? null : round2(job[key])),
          percent == null ? null : round2(percent), job.uncosted_hours,
        ];
      }),
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-4 print:hidden">
        <Button variant="outline" onClick={handleExportCsv} disabled={!data.length || isFetching}>
          <Download className="h-4 w-4" />Export CSV
        </Button>
        {id && <Link className="quiet-link" to="/reports?report=jobpl">Show all jobs</Link>}
      </div>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Metric label="Invoiced before tax" value={money(sum('income'))} />
        <Metric label="Written off" value={money(sum('bad_debt'))} />
        <Metric label="Costs" value={money(sum('labour') + sum('expenses') + sum('purchases') + sum('materials'))} />
        <Metric label="Estimated profit" value={money(sum('profit'))} />
      </div>
      <dl aria-label="Cost breakdown" className="panel flex flex-wrap gap-x-8 gap-y-3 px-5 py-4">
        {columns.filter(([key]) => ['labour', 'expenses', 'materials'].includes(key) || (key === 'purchases' && canReadPurchases))
          .map(([key, label]) => <div key={key} className="min-w-28 flex-1">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="money font-medium">{money(sum(key))}</dd>
          </div>)}
      </dl>
      <p className="text-sm text-muted-foreground">
        Lifetime revenue excludes drafts, voids and tax. Costs include staff hours at profile rates, recorded expenses and materials used.{' '}
        {canReadPurchases
          ? 'Job purchase allocations are included once under Purchases.'
          : 'Separate purchase totals require permission to read Purchases. Recorded job expenses still count towards costs.'}
      </p>
      {uncostedHours > 0 && <p className="text-warning">{round2(uncostedHours)} hours have no labour cost rate and contribute zero cost.</p>}
      <section className="panel overflow-auto">
        <table className="w-full whitespace-nowrap text-right [&_td]:px-4 [&_th]:px-4">
          <thead>
            <tr>
              <th scope="col" className="text-left">Job</th>
              <th scope="col" className="text-left">Client</th>
              <th scope="col" className="text-left">Status</th>
              {columns.map(([key, label]) => <th scope="col" key={key}>{label}</th>)}
              <th scope="col">Margin</th>
              <th scope="col">Uncosted Hours</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {data.map(job => {
              const percent = margin(job);
              return (
                <tr key={job.id}>
                  <td className="text-left"><Link className="quiet-link" to={`/jobs/${job.id}`}>{job.job_number} · {job.name}</Link></td>
                  <td className="text-left">{clientName(job) ?? '—'}</td>
                  <td className="text-left">{job.status ? <StatusBadge value={job.status} /> : '—'}</td>
                  {columns.map(([key]) => (
                    <td key={key} className={cn(key === 'profit' && (job.profit >= 0 ? 'font-medium text-success' : 'font-medium text-destructive'))}>
                      {job[key] == null ? '—' : money(job[key])}
                    </td>
                  ))}
                  <td>{percent == null ? '—' : `${percent.toFixed(1)}%`}</td>
                  <td>{round2(job.uncosted_hours)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!data.length && <EmptyState title={id ? 'No matching job to report' : 'No jobs to report'} />}
      </section>
    </div>
  );
}
