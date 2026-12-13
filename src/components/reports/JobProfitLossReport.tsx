import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { EmptyState, ErrorState, LoadingState, Metric } from '@/components/shared/Workspace';
import { useAuth } from '@/contexts/AuthContext';
import { useBranding } from '@/contexts/BrandingContext';
import { workspace } from '@/lib/records';

type JobMargin = {
  id:string;job_number:string;name:string;income:number;bad_debt:number;labour:number;
  materials:number;expenses:number;profit:number;uncosted_hours:number;
};

export default function JobProfitLossReport() {
  const [params] = useSearchParams();
  const { user } = useAuth();
  const id = params.get('job');
  const {formatCurrency:money} = useBranding();
  const {data,error,refetch} = useQuery({
    queryKey:['profitability',user.id,id],
    queryFn:()=>workspace<JobMargin[]>('profitability',{id}),
  });
  if (error) return <ErrorState message={error.message} retry={refetch} />;
  if (!data) return <LoadingState />;
  const sum = (key:keyof JobMargin) => data.reduce((n,r)=>n+Number(r[key]),0);
  const columns = {income:'Invoiced',bad_debt:'Written off',labour:'Labour',expenses:'Expenses',materials:'Materials',profit:'Profit'};
  return <div className="space-y-4">
    {id && <Link className="quiet-link" to="/reports?report=jobpl">Show all jobs</Link>}
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      <Metric label="Invoiced before tax" value={money(sum('income'))} />
      <Metric label="Costs" value={money(sum('labour')+sum('expenses')+sum('materials'))} />
      <Metric label="Written off" value={money(sum('bad_debt'))} />
      <Metric label="Estimated profit" value={money(sum('profit'))} />
    </div>
    <p className="text-sm text-muted-foreground">Lifetime revenue excludes drafts, voids and tax. Costs include staff hours at profile rates, recorded expenses and materials used. Purchase expenses are counted once.</p>
    {sum('uncosted_hours')>0 && <p className="text-warning">{sum('uncosted_hours')} hours have no labour cost rate and contribute zero cost.</p>}
    <section className="panel overflow-auto">
      <table className="w-full whitespace-nowrap text-right [&_td]:px-4 [&_th]:px-4">
        <thead><tr><th className="text-left">Job</th>{Object.values(columns).map(label=><th key={label}>{label}</th>)}<th>Margin</th></tr></thead>
        <tbody className="divide-y">{data.map(r=><tr key={r.id}>
          <td className="text-left"><Link className="quiet-link" to={`/jobs/${r.id}`}>{r.job_number} · {r.name}</Link></td>
          {Object.keys(columns).map(key=><td key={key}>{money(Number(r[key]))}</td>)}
          <td>{r.income ? `${(100*r.profit/r.income).toFixed(1)}%` : '—'}</td>
        </tr>)}</tbody>
      </table>
      {!data.length && <EmptyState title="No jobs to report" />}
    </section>
  </div>;
}
