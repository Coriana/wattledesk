import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { FileSpreadsheet, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { Field, Picker } from '@/components/shared/Editor';
import { ErrorState, LoadingState } from '@/components/shared/Workspace';
import ImportBillCSVDialog from '@/components/purchases/ImportBillCSVDialog';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { useBranding } from '@/contexts/BrandingContext';
import { usePermissions } from '@/contexts/PermissionContext';
import { supabase } from '@/integrations/supabase/client';
import { dayKey, humanize } from '@/lib/formatting';
import { round } from '@/lib/invoices';
import { workspace } from '@/lib/records';
import { uuid } from '@/lib/utils';
import type { Tables } from '@/integrations/supabase/types';

interface Props {
  purchase?: Tables<'purchases'> & {bank_account_id?:string};
  vendorId?:string;
  saved:()=>void;
  close:()=>void;
}
interface Allocation {
  id:string;
  type:'inventory_restock'|'general'|'job_expense';
  amount:number;
  item_id?:string;
  job_id?:string;
  quantity?:number;
  description?:string;
}
type Choice = {id:string;name:string};
const methods = ['bank_transfer','credit_card','card','cash','cheque','paypal','other'].map(id=>({id,name:humanize(id)}));

export default function PurchaseDialog(props:Props) {
  const {purchase,close} = props;
  const {user} = useAuth();
  const {canRead,canWrite} = usePermissions();
  const {data,error,refetch} = useQuery({
    queryKey:['purchase-options',user.id,purchase?.id],
    gcTime:0,
    refetchOnWindowFocus:false,
    queryFn:async()=>{
      const [jobs,items,vendors,banks,settings,lines] = await Promise.all([
        canRead('jobs') && canWrite('expenses') ? supabase.from('jobs').select('id,job_number,name').order('name') : null,
        canWrite('inventory') ? supabase.from('items').select('id,name,sku').order('name') : null,
        canRead('vendors') ? supabase.from('vendors').select('id,name').order('name') : null,
        canWrite('banking') ? supabase.from('bank_accounts').select('id,name').eq('is_active',true).order('name') : null,
        supabase.from('company_settings').select('default_tax_rate').limit(1).single(),
        purchase ? supabase.from('purchase_allocations').select('*').eq('purchase_id',purchase.id) : null,
      ]);
      for (const result of [jobs,items,vendors,banks,settings,lines]) if(result?.error) throw new Error(result.error.message);
      return {
        jobs:jobs?.data.map(j=>({id:j.id,name:`${j.job_number} · ${j.name}`})) || [],
        items:items?.data.map(i=>({id:i.id,name:`${i.sku} · ${i.name}`})) || [],
        vendors:vendors?.data || [],banks:banks?.data || [],rate:settings.data.default_tax_rate ?? 0,
        lines:lines?.data.map(line=>({...line,type:line.allocation_type})) || [],
      };
    },
  });
  return <Dialog open onOpenChange={value=>!value && close()}>
    <DialogContent className="max-w-[min(95vw,40rem)] p-5 sm:p-6">
      <DialogTitle>{purchase?'Edit purchase':'Pay vendor'}</DialogTitle>
      <DialogDescription>Allocate the payment to business costs, jobs or inventory.</DialogDescription>
      {error ? <ErrorState message={error.message} retry={refetch} /> : !data ? <LoadingState /> : <PurchaseForm {...props} {...data} />}
    </DialogContent>
  </Dialog>;
}

function PurchaseForm({purchase,vendorId,close,saved,jobs,items,vendors,banks,rate,lines}:Props & {
  jobs:Choice[];items:Choice[];vendors:Choice[];banks:Choice[];rate:number;lines:Allocation[];
}) {
  const {toast} = useToast();
  const {formatCurrency} = useBranding();
  const [importing,setImporting] = useState(false);
  const [vendor,setVendor] = useState(purchase ? purchase.vendor_id : vendorId);
  const [method,setMethod] = useState(purchase?.payment_method || 'bank_transfer');
  const [bank,setBank] = useState(purchase?.bank_account_id);
  const [receipt,setReceipt] = useState(purchase?.receipt_url);
  const [total,setTotal] = useState(purchase?.total || 0);
  const [tax,setTax] = useState(purchase?.tax_amount || 0);
  const [inclusive,setInclusive] = useState(!purchase);
  const [description,setDescription] = useState(purchase?.description || '');
  const [allocations,setAllocations] = useState<Allocation[]>(()=>lines.length?lines:[{id:uuid(),type:'general',amount:total}]);
  const allocated = round(allocations.reduce((sum,a)=>sum+a.amount,0));
  const types = [{id:'general',name:'General expense'}];
  if (jobs.length) types.push({id:'job_expense',name:'Job expense'});
  if (items.length) types.push({id:'inventory_restock',name:'Inventory restock'});

  function changeAmount(value:number,included=inclusive,nextTax=tax) {
    const gross = included ? value : round(value+nextTax);
    setTotal(gross);
    setTax(included?round(gross*rate/(100+rate)):nextTax);
    if (allocations.length===1) setAllocations([{...allocations[0],amount:gross}]);
  }
  function update(id:string,changes:Partial<Allocation>) {
    setAllocations(allocations.map(a=>a.id===id?{...a,...changes}:a));
  }
  const upload = useMutation({
    mutationFn:async(file:File)=>{
      const storage = supabase.storage.from('images');
      const path = `receipts/${uuid()}.${file.name.split('.').pop()}`;
      const result = await storage.upload(path,file);
      if (result.error) throw new Error(result.error.message);
      return storage.getPublicUrl(path).data.publicUrl;
    },
    onSuccess:setReceipt,
  });
  const save = useMutation({
    mutationFn:(form:FormData)=>workspace('purchase',{
      ...Object.fromEntries(form),id:purchase?.id,description,total,tax_amount:tax,vendor_id:vendor,
      payment_method:method,bank_account_id:bank,receipt_url:receipt,allocations,
    }),
    onSuccess:()=>{
      toast({title:purchase?'Purchase updated':'Payment recorded'});
      close();saved();
    },
  });
  return <>
    <form className="space-y-4" onSubmit={e=>{e.preventDefault();save.mutate(new FormData(e.currentTarget));}}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Date" name="date" type="date" defaultValue={purchase?.date || dayKey()} required />
        <Picker label="Vendor" value={vendor} options={vendors} onChange={setVendor} />
        {!vendor && <Field label="Unlisted vendor" name="vendor_name" defaultValue={purchase?.vendor_name || ''} />}
        <Field label="Description" id="purchase-description" required value={description} onChange={e=>setDescription(e.target.value)} />
        <Field label="Reference" name="reference" defaultValue={purchase?.reference || ''} />
        <Picker label="Payment method" options={methods} value={method} onChange={setMethod} />
        {!!banks.length && <Picker label="Paid from" options={banks} value={bank} onChange={setBank} disabled={!!purchase} />}
      </div>
      <div className="space-y-3 rounded-lg bg-muted/60 p-3">
        <label className="flex items-center gap-2"><input type="checkbox" checked={inclusive} onChange={e=>{
          setInclusive(e.target.checked);
          if (e.target.checked) changeAmount(total,true);
        }} /> Amount includes tax ({rate}%)</label>
        <div className="grid grid-cols-2 gap-3">
          <Field label={inclusive?'Total':'Before tax'} type="number" id="purchase-total" min=".01" step=".01" required
            value={(inclusive?total:round(total-tax)) || ''} onChange={e=>changeAmount(Number(e.target.value))} />
          <Field label="Tax" type="number" min="0" step=".01" value={tax} readOnly={inclusive}
            onChange={e=>changeAmount(round(total-tax),false,Number(e.target.value))} />
        </div>
        <p className="money text-right font-medium">Total {formatCurrency(total)}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-auto font-medium">Allocations</h3>
        <Button type="button" size="sm" variant="outline" onClick={()=>setImporting(true)}><FileSpreadsheet />Import CSV</Button>
        <Button type="button" size="sm" variant="outline" onClick={()=>setAllocations([...allocations,{id:uuid(),type:'general',amount:Math.max(0,round(total-allocated))}])}><Plus />Split</Button>
      </div>
      {allocations.map(a=><div key={a.id} className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2">
        <Picker required label="Type" options={types} value={a.type} onChange={type=>update(a.id,{type:type as Allocation['type'],item_id:null,job_id:null,quantity:1})} />
        <div className="flex items-end gap-1">
          <Field label="Allocated" type="number" min=".01" step=".01" required value={a.amount || ''} onChange={e=>update(a.id,{amount:Number(e.target.value)})} />
          {allocations.length>1 && <Button type="button" aria-label="Remove allocation" variant="ghost" size="icon" onClick={()=>setAllocations(allocations.filter(o=>o.id!==a.id))}><Trash2 /></Button>}
        </div>
        {a.type==='job_expense' && <Picker required label="Job" options={jobs} value={a.job_id} onChange={job_id=>update(a.id,{job_id})} />}
        {a.type==='inventory_restock' && <>
          <Picker required label="Item" options={items} value={a.item_id} onChange={item_id=>update(a.id,{item_id})} />
          <Field label="Quantity" type="number" min=".01" step=".01" required value={a.quantity || ''} onChange={e=>update(a.id,{quantity:Number(e.target.value)})} />
        </>}
        {a.description && <p className="text-muted-foreground">{a.description}</p>}
      </div>)}
      {allocated!==total && <p role="status" className="text-warning">{formatCurrency(total-allocated)} remaining to allocate</p>}
      {receipt ? <div className="flex items-center gap-2">
        <a className="quiet-link" href={receipt} target="_blank" rel="noreferrer">View receipt ↗</a>
        <Button type="button" variant="ghost" onClick={()=>setReceipt(null)}>Remove</Button>
      </div> : <Field label="Receipt" type="file" accept="image/*,.pdf" disabled={upload.isPending}
        onChange={e=>{if(e.target.files[0]) upload.mutate(e.target.files[0]);}} />}
      <label className="grid gap-2 font-medium">Notes<Textarea className="font-normal" name="notes" defaultValue={purchase?.notes || ''} /></label>
      {(upload.error || save.error) && <p role="alert" className="text-destructive">{(upload.error || save.error).message}</p>}
      <Button className="w-full" disabled={save.isPending || upload.isPending || total!==allocated || !total}>
        {save.isPending?'Saving…':purchase?'Save purchase':'Record payment'}
      </Button>
    </form>
    {importing && <ImportBillCSVDialog open onOpenChange={setImporting} vendorId={vendor}
      vendorName={vendors.find(v=>v.id===vendor)?.name} onImport={rows=>{
        const gross=round(rows.reduce((sum,a)=>sum+a.amount,0));
        setTotal(gross);setTax(inclusive?round(gross*rate/(100+rate)):0);
        setDescription(description || 'Imported bill');
        setAllocations(rows.map(row=>({...row,id:uuid()})));
        setImporting(false);
      }} />}
  </>;
}
