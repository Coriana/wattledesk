import { useState } from 'react';
import { differenceInCalendarDays, parseISO } from 'date-fns';
import { useMutation } from '@tanstack/react-query';
import { Link2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { EmptyState } from '@/components/shared/Workspace';
import { useToast } from '@/hooks/use-toast';
import { useBranding } from '@/contexts/BrandingContext';
import { usePermissions } from '@/contexts/PermissionContext';
import { displayDate } from '@/lib/formatting';
import { round } from '@/lib/invoices';
import { workspace } from '@/lib/records';
import { cn } from '@/lib/utils';

export interface StatementEntry {id:string;date:string;amount:number;reference:string;description?:string;label?:string}

export function ReconciliationPanel({ transactions, candidates, onReconciled }: {
  transactions:StatementEntry[];candidates:StatementEntry[];onReconciled:()=>void;
}) {
  const { formatCurrency:money } = useBranding();
  const { canWrite } = usePermissions();
  const { toast } = useToast();
  const [id,setId] = useState('');
  const [search,setSearch] = useState('');
  const filtered = transactions.filter(row=>`${row.description} ${row.reference || ''} ${row.amount}`.toLowerCase().includes(search.toLowerCase()));
  const tx = filtered.find(t=>t.id===id) || filtered[0];
  const matches = tx ? candidates.filter(c=>round(c.amount)===round(tx.amount)).map(c=>({
    ...c, days:Math.abs(differenceInCalendarDays(parseISO(c.date),parseISO(tx.date))),
    referenceMatch:!!c.reference && `${tx.reference} ${tx.description}`.toLowerCase().includes(c.reference.toLowerCase()),
  })).sort((a,b)=>Number(b.referenceMatch)-Number(a.referenceMatch) || a.days-b.days) : [];
  const match = useMutation({
    mutationFn:(match:string)=>workspace('reconcile',{id:tx.id,match}),
    onSuccess:()=>{onReconciled();setId('');toast({title:'Transaction reconciled'});},
    onError:err=>toast({title:'Could not reconcile',description:err.message,variant:'destructive'}),
  });
  if (!transactions.length) return <div className="panel"><EmptyState title="All caught up">No statement lines awaiting reconciliation.</EmptyState></div>;
  return <div className="grid items-start gap-4 lg:grid-cols-2">
    <section className="panel">
      <div className="panel-heading"><h2 className="section-title">Statement lines · {filtered.length}</h2>
        <Input aria-label="Search statement" placeholder="Search amount, description or reference" value={search} onChange={e=>setSearch(e.target.value)} />
      </div>
      <div className="max-h-64 overflow-auto lg:max-h-[54vh]">
        {!filtered.length && <EmptyState title="No matching transactions" />}
        {filtered.map(t=><button key={t.id} aria-pressed={t.id===tx.id} onClick={()=>setId(t.id)}
          className={cn('flex w-full items-center justify-between gap-3 border-t px-5 py-4 text-left hover:bg-muted',t.id===tx.id && 'bg-accent text-accent-foreground')}>
          <span className="min-w-0 break-words">{t.description}<span className="block text-xs text-muted-foreground">{displayDate(t.date)} · {t.reference || 'No reference'}</span></span>
          <span className="money font-semibold">{money(t.amount)}</span>
        </button>)}
      </div>
    </section>
    {tx && <section className="panel">
      <div className="panel-heading"><div><h2 className="section-title">Matching {tx.amount>0?'payments':'purchases'}</h2>
        <p className="mt-1 text-xs text-muted-foreground">{money(tx.amount)} · {displayDate(tx.date)} · {tx.description}</p></div></div>
      {!matches.length && <EmptyState title="No exact amount matches">Check the amount and deposit account, or record the missing entry in Payments.</EmptyState>}
      {matches.map(c=><div className="flex flex-wrap items-center justify-between gap-2 border-t p-5" key={c.id}>
        <div><p className="font-semibold">{c.label} · {money(c.amount)}</p><p>{displayDate(c.date)} · {c.reference || 'No reference'}</p>
          <p className="text-xs text-muted-foreground">Exact amount · {c.days?`${c.days} days apart`:'same day'}{c.referenceMatch?' · reference matches':''}</p>
        </div>
        {canWrite('banking') && <Button size="sm" disabled={match.isPending} onClick={()=>match.mutate(c.id)}><Link2 />Match</Button>}
      </div>)}
      {canWrite('banking') && <div className="border-t p-4"><Button size="sm" variant="outline" disabled={match.isPending} onClick={()=>match.mutate(null)}>Reconcile without match</Button></div>}
    </section>}
  </div>;
}
