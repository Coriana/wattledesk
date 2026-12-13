import { supabase } from '@/integrations/supabase/client';
import { displayDate } from '@/lib/formatting';
import type { JobWorkspace } from '@/hooks/useJob';
import type { Tables } from '@/integrations/supabase/types';

export type Invoice = Tables<'invoices'>;
export type Tax = Pick<Tables<'tax_rates'>,'id'|'name'|'rate'|'is_default'>;
export type Line = Partial<Tables<'invoice_lines'>> & { description:string; quantity:number; unit_price:number; tax_rate:number };
export interface BillingData {
  invoice?:Invoice;
  number:string;
  company:Tables<'company_settings'>;
  clients:{id:string;name:string;email:string;payment_terms:number;credit:number;billing_address:string}[];
  jobs:{id:string;name:string;job_number:string;client_id:string;trading_name_id:string}[];
  trading:{id:string;name:string;abn:string;details:string}[];
  defaultTrading?:string;
  lines:Line[];
  taxes:Tax[];
  payments:Tables<'payments'>[];
  history:{action:string;status:string;created_at:string}[];
}

export function round(n:number) { return Math.round((n+Number.EPSILON)*100)/100; }

export function taxFields(tax?:Tax) {
  return {tax_rate:tax?.rate ?? 0,tax_name:tax?.name || null,tax_rate_id:tax?.id || null};
}

export function workLines(data:JobWorkspace, tax:Tax): Line[] {
  return [
    ...data.time.filter(t=>t.is_billable && !t.billed).map(t=>({
      ...taxFields(tax),description:`${t.description || 'Labour'} · ${displayDate(t.date)}`,quantity:t.hours,
      unit_price:t.rate_override ?? data.job.hourly_rate ?? 0,timesheet_id:t.id,unit:'hours',
    })),
    ...data.expenses.filter(e=>e.is_billable && !e.billed).map(e=>({
      ...taxFields(tax),description:e.description,quantity:1,unit_price:e.amount,expense_id:e.id,
    })),
  ];
}

export async function emailInvoice(invoiceId:string, recipientEmail:string, message?:string, reminder=false) {
  const response = await fetch(`${import.meta.env.VITE_API_URL || 'http://localhost:3001/api'}/mail/send-invoice`, {
    method:'POST', headers:{'Content-Type':'application/json',Authorization:`Bearer ${localStorage.getItem('auth_token')}`},
    body:JSON.stringify({ invoiceId, recipientEmail, message, reminder }),
  });
  if (!response.ok) throw new Error((await response.json()).error || 'Unable to send');
}

export async function printInvoices(ids:string[]) {
  const print = window.open('','_blank');
  if (!print) throw new Error('Allow pop-ups to print invoices.');
  print.opener = null;
  try {
    const documents = await Promise.all(ids.map(async invoiceId => {
      const result = await supabase.functions.invoke('generate-invoice-pdf',{body:{ invoiceId }});
      if (result.error) throw new Error(result.error.message);
      return new DOMParser().parseFromString(result.data.html,'text/html');
    }));
    print.document.title = 'Invoices';
    print.document.head.append(...documents[0].head.querySelectorAll('style'));
    for (const doc of documents) {
      const section = print.document.createElement('section');
      section.append(...doc.body.children);
      print.document.body.appendChild(section);
    }
    const style = print.document.createElement('style');
    style.textContent = 'section+section{break-before:page}';
    print.document.head.append(style);
    print.print();
  } catch (err) {
    print.close();
    throw err;
  }
}
