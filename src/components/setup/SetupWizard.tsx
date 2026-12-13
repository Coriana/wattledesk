import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { ArrowRight, CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Field } from '@/components/shared/Editor';
import { usePermissions } from '@/contexts/PermissionContext';
import { dayKey } from '@/lib/formatting';
import { workspace } from '@/lib/records';
import { cn } from '@/lib/utils';
import type { ComponentProps, FormEvent } from 'react';

const steps = [
  ['Business details','These details appear on your invoices. You can edit them later in Settings.'],
  ['Billing defaults','Choose your usual tax rate, numbering and payment terms.'],
  ['Bank account','Add your first account for deposits and reconciliation, or leave it blank for now.'],
  ['Workspace ready','Your settings are saved. Start with a client or go to Today.'],
];
const locales = { AUD:'en-AU', CAD:'en-CA', EUR:'de-DE', GBP:'en-GB', NZD:'en-NZ', USD:'en-US' };
const defaults = {
  name:'',email:'',phone:'',address:'',abn:'',currency:'AUD',locale:'en-AU',trading:'',paypal:'',
  prefix:'INV-',number:'1',terms:'14',taxName:'GST',taxRate:'10',
  account:'',bank:'',bsb:'',accountNumber:'',opening:'0',openingDate:dayKey(),
};
export type SetupDefaults = Partial<typeof defaults>;

export function SetupWizard({ initial, onComplete }:{initial:SetupDefaults;onComplete:()=>void}) {
  const {canWrite} = usePermissions();
  const [step,setStep] = useState(0);
  const [draft,setDraft] = useState({...defaults,...initial});
  const [dismissed,setDismissed] = useState(false);
  const [title,description] = steps[step];
  const done = step===3;
  const invoice = `${draft.prefix.trim()}${String(draft.number).padStart(5,'0')}`;
  const formatExample = (amount:number) => {
    try {
      return new Intl.NumberFormat(draft.locale, { style:'currency', currency:draft.currency }).format(amount);
    } catch {
      return amount.toFixed(2);
    }
  };
  const taxRate = Number(draft.taxRate);
  const exampleTax = Number.isFinite(taxRate) ? taxRate : 0;
  const save = useMutation({
    mutationFn:()=>workspace('setup',draft),
    onSuccess:()=>setStep(3),
  });
  function field(key:keyof typeof defaults,label:string,props:Partial<ComponentProps<typeof Field>>={}) {
    return <Field id={key} label={label} value={draft[key]}
      onChange={e=>setDraft({...draft,[key]:e.target.value})} {...props} />;
  }
  function handleNext(e:FormEvent) {
    e.preventDefault();
    if (step===2 || (step===1 && !canWrite('banking'))) save.mutate();
    else setStep(step+1);
  }
  function handleClose() {
    if (save.isPending) return;
    if (done) onComplete();
    else setDismissed(true);
  }
  if (dismissed) return <div className="panel flex flex-wrap items-center justify-between gap-3 p-4">
    <span>Finish setting up your business and billing details.</span>
    <Button variant="outline" onClick={()=>setDismissed(false)}>Resume setup</Button>
  </div>;
  return <Dialog open onOpenChange={value=>!value && handleClose()}>
    <DialogContent className="max-w-[min(94vw,36rem)] gap-5 p-5 sm:p-7">
      <div className="space-y-2">
        {done ? <CheckCircle2 className="mb-4 size-8 text-success" /> :
          <p className="eyebrow">Workspace setup · Step {step+1} of {canWrite('banking')?3:2}</p>}
        <DialogTitle className="text-xl">{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
        {!done && <div className="flex gap-1 pt-2" aria-hidden>
          {[0,1,2].slice(0,canWrite('banking')?3:2).map(i=><div key={i} className={cn('h-1 flex-1 rounded-full bg-muted',i<=step && 'bg-primary')} />)}
        </div>}
      </div>
      {done ? <div className="space-y-4">
        <p className="rounded-lg bg-muted p-4">{draft.name} · {draft.currency} · First invoice {invoice}</p>
        <div className="flex flex-wrap gap-2">
          {canWrite('clients') && <Button asChild><Link to="/clients/new" onClick={onComplete}>Add first client <ArrowRight /></Link></Button>}
          {canWrite('jobs') && <Button variant="outline" asChild><Link to="/jobs/new" onClick={onComplete}>Create job</Link></Button>}
          <Button variant="ghost" onClick={onComplete}>Go to Today</Button>
        </div>
      </div> : <form key={step} onSubmit={handleNext} className="space-y-5">
        {step===0 && <div className="grid gap-4 sm:grid-cols-2">
          {field('name','Company name',{required:true,pattern:'.*\\S.*',autoFocus:true})}
          {field('trading','Trading name')}
          {field('email','Company email',{type:'email'})}
          {field('phone','Phone',{type:'tel'})}
          {field('address','Business address')}
          {field('abn','ABN / tax ID')}
          <label className="grid gap-2 font-medium">Currency
            <input aria-label="Currency" className="h-10 rounded-md border border-input bg-background px-3 font-normal" list="currencies"
              required maxLength={3} pattern="[A-Z]{3}" value={draft.currency}
              onChange={e=>{const currency=e.target.value.toUpperCase();setDraft({...draft,currency,locale:locales[currency] || draft.locale});}} />
            <datalist id="currencies">{Object.keys(locales).map(c=><option key={c} value={c} />)}</datalist>
          </label>
          {field('locale','Number format',{required:true,pattern:'[a-z]{2}(-[A-Z]{2})?',placeholder:'en-AU'})}
        </div>}
        {step===1 && <div className="grid grid-cols-2 gap-4">
          {field('taxName','Tax name',{required:true,autoFocus:true})}
          {field('taxRate','Tax rate (%)',{type:'number',step:'.01',min:0,max:100,required:true})}
          <div className="col-span-2 rounded-lg bg-secondary/50 p-3 text-sm">
            <strong>Tax preview:</strong> A {formatExample(100)} item + {formatExample(exampleTax)} {draft.taxName || 'tax'} = <strong>{formatExample(100 + exampleTax)}</strong>
          </div>
          {field('prefix','Invoice prefix',{required:true,maxLength:10,pattern:'.*[^\\s\\-].*'})}
          {field('number','Starting number',{type:'number',min:1,required:true})}
          {field('terms','Terms (days)',{type:'number',min:0,max:365,required:true})}
          {field('paypal','PayPal email',{type:'email'})}
          <div className="col-span-2 rounded-lg bg-muted p-3">First invoice: <strong>{invoice}</strong> · {Number(draft.terms)?`Due in ${draft.terms} days`:'Due on receipt'}</div>
        </div>}
        {step===2 && <div className="grid gap-4 sm:grid-cols-2">
          {field('account','Account name',{autoFocus:true,required:!!(draft.bank || draft.bsb || draft.accountNumber || Number(draft.opening))})}
          {field('bank','Bank name')}
          {field('bsb','BSB')}
          {field('accountNumber','Account number')}
          {field('opening','Opening balance',{type:'number',step:'.01'})}
          {field('openingDate','Balance date',{type:'date',required:true})}
        </div>}
        {save.error && <p role="alert" className="text-destructive">{save.error.message}</p>}
        <div className="flex justify-between gap-2 border-t pt-4">
          <Button type="button" variant="ghost" disabled={save.isPending} onClick={()=>step?setStep(step-1):handleClose()}>{step?'Back':'Set up later'}</Button>
          <Button type="submit" disabled={save.isPending}>{save.isPending?'Saving…':step===(canWrite('banking')?2:1)?'Finish setup':'Continue'}<ArrowRight /></Button>
        </div>
      </form>}
    </DialogContent>
  </Dialog>;
}
