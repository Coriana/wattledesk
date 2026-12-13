import { useState } from 'react';
import { format, subMonths } from 'date-fns';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { EmptyState } from '@/components/shared/Workspace';
import { useBranding } from '@/contexts/BrandingContext';

export type Monthly = { month: string; total: number };

export default function CashFlow({ received, spent }: { received?: Monthly[]; spent?: Monthly[] }) {
  const { formatCurrency } = useBranding();
  const [months, setMonths] = useState(6);
  const values = Array.from({ length: months }, (_, i) => {
    const date = subMonths(new Date(), months - i - 1);
    const total = (rows: Monthly[]) => rows?.find(row => row.month === format(date, 'yyyy-MM'))?.total ?? 0;
    return { label: format(date, 'MMM'), Received: total(received), Purchases: total(spent) };
  });
  return <section className="panel">
    <div className="panel-heading">
      <h2 className="section-title">Cash flow</h2>
      <select className="rounded-md border bg-card px-2 py-1.5 text-xs font-medium" aria-label="Cash flow period" value={months} onChange={e => setMonths(Number(e.target.value))}>
        {[3, 6, 12].map(n => <option key={n} value={n}>Last {n} months</option>)}
      </select>
    </div>
    <div className="flex flex-wrap gap-x-6 gap-y-2 px-5 text-xs">
      {received && <span className="flex items-center gap-2"><span className="size-2 rounded-full bg-primary" />Received <b className="money">{formatCurrency(values.reduce((n,v) => n + v.Received, 0))}</b></span>}
      {spent && <span className="flex items-center gap-2"><span className="size-2 rounded-full bg-success" />Purchases <b className="money">{formatCurrency(values.reduce((n,v) => n + v.Purchases, 0))}</b></span>}
    </div>
    <div className="h-56 px-4 pb-2 pt-5">
      {values.some(row => row.Received || row.Purchases) ? <ResponsiveContainer>
        <AreaChart data={values} accessibilityLayer margin={{ right: 14, top: 5 }}>
          <defs>
            <linearGradient id="income" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="hsl(var(--primary))" stopOpacity={0.24} />
              <stop offset="100%" stopColor="hsl(var(--primary))" stopOpacity={0.01} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeDasharray="3 4" />
          <XAxis dataKey="label" axisLine={false} tickLine={false} className="text-xs" stroke="hsl(var(--muted-foreground))" tickMargin={10} />
          <YAxis width={46} axisLine={false} tickLine={false} className="text-xs" stroke="hsl(var(--muted-foreground))" tickFormatter={n => Intl.NumberFormat(undefined, { notation: 'compact' }).format(n)} />
          <Tooltip content={({ active, payload, label }) => active && payload?.length ? <div className="panel space-y-1 p-3 text-xs"><b>{label}</b>{payload.map(p => <p key={p.dataKey as string}>{p.name}: {formatCurrency(Number(p.value))}</p>)}</div> : null} />
          {spent && <Area type="monotone" name="Purchases" dataKey="Purchases" stroke="hsl(var(--success))" strokeWidth={2} fill="transparent" isAnimationActive={false} />}
          {received && <Area type="monotone" name="Received" dataKey="Received" stroke="hsl(var(--primary))" strokeWidth={2.5} fill="url(#income)" isAnimationActive={false} />}
        </AreaChart>
      </ResponsiveContainer> : <EmptyState title="No cash activity in this period">Recorded payments and purchases will appear here.</EmptyState>}
    </div>
  </section>;
}
