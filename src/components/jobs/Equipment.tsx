import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { addMonths, parseISO, setDate } from 'date-fns';
import { Pencil, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { useConfirm } from '@/components/ConfirmDialog';
import { ConfirmDelete, Field, Picker } from '@/components/shared/Editor';
import { EmptyState, StatusBadge } from '@/components/shared/Workspace';
import { useAssetConflicts } from '@/hooks/useAssetConflicts';
import { useToast } from '@/hooks/use-toast';
import { useBranding } from '@/contexts/BrandingContext';
import { usePermissions } from '@/contexts/PermissionContext';
import { supabase } from '@/integrations/supabase/client';
import { dayKey, displayDate } from '@/lib/formatting';
import { unwrap, workspace } from '@/lib/records';
import type { JobWorkspace } from '@/hooks/useJob';
import type { Tables } from '@/integrations/supabase/types';

type Props = { data:JobWorkspace; refresh:()=>void; add:boolean };

export function Materials({ data, refresh, add }: Props) {
  const confirm = useConfirm();
  const { canWrite } = usePermissions();
  const { toast } = useToast();
  const { formatCurrency } = useBranding();
  const writable = canWrite('inventory') && canWrite('jobs');
  const [open, setOpen] = useState(add);
  const [item, setItem] = useState('');
  const [qty, setQty] = useState(1);
  const [notes,setNotes] = useState('');
  const items = useQuery<Tables<'items'>[]>({
    queryKey:['available-stock', data.job.id],
    enabled:open && writable,
    queryFn:async () => unwrap(await supabase.from('items').select('id,name,sku,current_stock').eq('is_active',true).order('name')),
  });
  const stock = items.data?.find(i => i.id === item)?.current_stock || 0;
  const save = useMutation({
    mutationFn: (remove?:JobWorkspace['materials'][number]) => workspace('material', {
      job:data.job.id, quantity:qty, notes,item:remove?.item_id || item,undo:remove?.id,allowNegative:qty > stock,
    }),
    onSuccess: () => {setOpen(false);setItem('');setQty(1);setNotes('');refresh();items.refetch();toast({title:'Stock updated'});},
    onError: err => toast({title:'Could not update stock',description:err.message,variant:'destructive'}),
  });
  async function handleUseStock() {
    if (!item || save.isPending) return;
    if (qty > stock && !await confirm({
      title: 'Use more stock than is available?',
      description: `Only ${stock} available. Using ${qty} will leave a negative stock balance.`,
      confirmLabel: 'Use anyway',
    })) return;
    save.mutate(undefined);
  }
  return <section className="panel">
    <div className="panel-heading"><h2 className="section-title">Materials used</h2>{writable && !open && <Button size="sm" variant="outline" onClick={() => setOpen(true)}><Plus />Use material</Button>}</div>
    {open && writable && <form className="space-y-4 border-t p-5" onSubmit={e => {e.preventDefault(); void handleUseStock();}}>
      <Picker label="Item" required value={item} options={(items.data || []).map(i => ({id:i.id,name:`${i.name} · ${i.sku} · ${i.current_stock} in stock`}))} onChange={setItem} />
      <Field label="Quantity" type="number" required min="0.01" step="0.01" value={qty} onChange={e => setQty(Number(e.target.value))} />
      <Field label="Notes" value={notes} onChange={e => setNotes(e.target.value)} />
      {item && qty > stock && <p role="alert" className="text-warning">Only {stock} available. Continuing creates negative stock.</p>}
      <div className="flex gap-2"><Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button disabled={!item || save.isPending}>Use stock</Button></div>
    </form>}
    {!data.materials.length && !open && <EmptyState title="No materials used" />}
    {data.materials.map(m => <div key={m.id} className="flex flex-wrap items-center gap-3 border-t px-5 py-3">
      <div className="min-w-32 flex-1"><Link className="quiet-link" to={`/inventory/${m.item_id}`}>{Math.abs(m.quantity)} × {m.name}</Link>
        <p className="text-xs text-muted-foreground">{displayDate(m.created_at)} · {m.notes}</p></div>
      {formatCurrency(Math.abs(m.quantity)*m.unit_cost)}
      {writable && <ConfirmDelete title="Return material?" description="The quantity will be added back to inventory." onConfirm={() => save.mutate(m)} />}
    </div>)}
  </section>;
}

export function Equipment({ data, refresh, add }: Props) {
  const confirm = useConfirm();
  const { job, equipment } = data;
  const { canWrite } = usePermissions();
  const { toast } = useToast();
  const { formatCurrency } = useBranding();
  const writable = canWrite('assets') && canWrite('jobs');
  const { checkAssetAvailability } = useAssetConflicts(job.id);
  const fresh = { billing_day:1,billing_frequency:'monthly',invoice_lead_days:7,rental_start_date:dayKey(),billing_in_advance:data.settings.default_billing_in_advance,is_active:true };
  const [draft,setDraft] = useState<Partial<Tables<'job_assets'>>>(add ? fresh : null);
  const { data: assets = [] } = useQuery<Tables<'assets'>[]>({
    queryKey:['available-assets',job.id],enabled:!!draft && writable,
    queryFn:async () => unwrap(await supabase.from('assets').select('*').neq('status','retired').order('name')),
  });
  const available = assets.filter(a => !a.assigned_client_id && !a.assigned_job_id && !equipment.some(r => r.asset_id === a.id && r.is_active));
  const conflict = draft?.is_active && draft.asset_id ? checkAssetAvailability(draft.asset_id,draft.rental_start_date,draft.rental_end_date,draft.id) : null;
  const save = useMutation({
    mutationFn: async (remove?:JobWorkspace['equipment'][number]) => {
      const asset = remove?.asset_id || draft.asset_id;
      if (remove) unwrap(await supabase.from('job_assets').delete().eq('id',remove.id));
      else {
        const { rental_rate, rental_start_date, rental_end_date, billing_frequency, billing_day, billing_in_advance, invoice_lead_days, is_active } = draft;
        const start = parseISO(rental_start_date);
        const next = setDate(start,billing_day);
        const next_invoice_date = draft.next_invoice_date || dayKey(next <= start ? addMonths(next,1) : next);
        const row = { rental_rate,rental_start_date,rental_end_date:rental_end_date || null,billing_frequency,billing_day,billing_in_advance,invoice_lead_days,is_active,next_invoice_date };
        unwrap(await (draft.id ? supabase.from('job_assets').update(row).eq('id',draft.id) :
          supabase.from('job_assets').insert({...row,job_id:job.id,asset_id:asset})));
      }
      const remaining = unwrap(await supabase.from('job_assets').select('id').eq('asset_id',asset).eq('is_active',true));
      if (!remaining.length || (!remove && draft.is_active)) {
        unwrap(await supabase.from('assets').update({ assigned_client_id:remaining.length ? job.client_id : null }).eq('id',asset));
      }
    },
    onSuccess: () => {setDraft(null);refresh();toast({title:'Rental updated'});},
    onError: err => toast({title:'Could not update rental',description:err.message,variant:'destructive'}),
  });
  async function handleSaveRental() {
    if (!draft.asset_id || save.isPending || conflict?.conflictType === 'blocked') return;
    if (conflict && !await confirm({
      title: 'Asset availability warning',
      description: conflict.message,
      confirmLabel: 'Save anyway',
    })) return;
    save.mutate(undefined);
  }
  return <section className="panel">
    <div className="panel-heading"><h2 className="section-title">Equipment rentals</h2>{writable && !draft && <Button variant="outline" size="sm" onClick={() => setDraft(fresh)}><Plus />Add rental</Button>}</div>
    {draft && writable && <form className="space-y-4 border-t p-5" onSubmit={e => {e.preventDefault();void handleSaveRental();}}>
      {!draft.id && <Picker label="Asset" required options={available.map(a => ({id:a.id,name:`${a.name} · ${a.asset_tag}`}))} value={draft.asset_id} onChange={asset_id => {
        const asset = assets.find(a => a.id === asset_id);
        setDraft({...draft,asset_id,rental_rate:asset?.default_rental_rate,billing_frequency:asset?.default_billing_frequency || 'monthly'});
      }} />}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Start" type="date" required value={draft.rental_start_date} onChange={e => setDraft({...draft,rental_start_date:e.target.value})} />
        <Field label="End" type="date" min={draft.rental_start_date} value={draft.rental_end_date || ''} onChange={e => setDraft({...draft,rental_end_date:e.target.value})} />
        <Field label="Rental rate" type="number" required min="0" step=".01" value={draft.rental_rate ?? ''} onChange={e => setDraft({...draft,rental_rate:Number(e.target.value)})} />
        <Picker label="Frequency" required value={draft.billing_frequency} options={['monthly','quarterly','yearly'].map(id=>({id,name:id}))} onChange={billing_frequency => setDraft({...draft,billing_frequency})} />
        <Field label="Billing day" type="number" min={1} max={28} value={draft.billing_day} onChange={e => setDraft({...draft,billing_day:Number(e.target.value)})} />
        <Field label="Invoice lead days" type="number" min={0} max={30} value={draft.invoice_lead_days} onChange={e => setDraft({...draft,invoice_lead_days:Number(e.target.value)})} />
        <Field label="Next invoice date" type="date" value={draft.next_invoice_date || ''} onChange={e => setDraft({...draft,next_invoice_date:e.target.value})} />
        <label className="flex items-center gap-2"><Switch checked={Boolean(draft.billing_in_advance)} onCheckedChange={billing_in_advance => setDraft({...draft,billing_in_advance})} />Bill in advance</label>
        <label className="flex items-center gap-2"><Switch checked={Boolean(draft.is_active)} onCheckedChange={is_active => setDraft({...draft,is_active})} />Active</label>
      </div>
      {conflict && <p className="text-warning">{conflict.message}</p>}
      <div className="flex gap-2"><Button type="button" variant="outline" onClick={() => setDraft(null)}>Cancel</Button><Button disabled={!draft.asset_id || save.isPending || conflict?.conflictType==='blocked'}>Save rental</Button></div>
    </form>}
    {!equipment.length && !draft && <EmptyState title="No equipment rented" />}
    {equipment.map(r => <div key={r.id} className="flex flex-wrap items-center gap-3 border-t px-5 py-3">
      <div className="min-w-40 flex-1"><Link className="quiet-link" to={`/assets/${r.asset_id}`}>{r.name} · {r.asset_tag}</Link><p>{displayDate(r.rental_start_date)} – {displayDate(r.rental_end_date)}</p>
        <p className="text-xs text-muted-foreground">Next invoice: {displayDate(r.next_invoice_date)}</p></div>
      <StatusBadge value={r.is_active ? 'active' : 'inactive'} />{formatCurrency(r.rental_rate)} / {r.billing_frequency}
      {writable && <><Button size="icon" aria-label="Edit rental" variant="ghost" onClick={() => setDraft(r)}><Pencil /></Button>
        {!r.billed && <ConfirmDelete title="Remove rental?" description="Remove this rental and release the equipment." onConfirm={() => save.mutate(r)} />}</>}
    </div>)}
  </section>;
}
