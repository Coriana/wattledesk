import { apiFetch } from '@/integrations/supabase/client';
import { invalidateCachedViews } from '@/lib/queryClient';
import { dayKey, displayDate } from '@/lib/formatting';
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
  history:{action:string;status:string;created_at:string;emailed_to?:string;reminder?:number}[];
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

async function postInvoiceRequest(path: string, body: object, fallbackError: string) {
  const response = await apiFetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    throw new Error(result?.error || fallbackError);
  }
  return response;
}

export async function emailInvoice(invoiceId: string, recipientEmail: string, message?: string, reminder = false) {
  await postInvoiceRequest('/mail/send-invoice', { invoiceId, recipientEmail, message, reminder }, 'Unable to send invoice');
  invalidateCachedViews();
}

interface BulkEmailResult {
  sent: number;
  total: number;
  failures: { invoiceNumber: string; reason: string }[];
}

export async function emailInvoices(invoiceIds: string[]): Promise<BulkEmailResult> {
  const response = await postInvoiceRequest('/mail/send-invoices', { invoiceIds }, 'Unable to send invoices');
  invalidateCachedViews();
  return response.json();
}

export async function downloadInvoices(invoiceIds: string[], invoiceNumber?: string) {
  const response = invoiceIds.length === 1
    ? await postInvoiceRequest('/functions/generate-invoice-pdf', { invoiceId: invoiceIds[0] }, 'Unable to generate invoice PDF')
    : await postInvoiceRequest('/functions/generate-invoices-pdf', { invoiceIds }, 'Unable to generate invoices PDF');
  const pdf = await response.blob();
  if (pdf.type !== 'application/pdf') throw new Error('The server did not return a PDF.');

  const url = URL.createObjectURL(pdf);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${invoiceNumber || `invoices-${dayKey()}`}.pdf`.replace(/[/\\]/g, '_');
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
