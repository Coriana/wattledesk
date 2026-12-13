import { getDatabase } from '../db/database.js';

export function escapeHtml(value: unknown) {
  return String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;')
    .replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
}

interface TradingName {
  id:string;
  name:string;
  abn:string;
  bank_name:string;
  bank_account_name:string;
  bank_account_number:string;
  bank_bsb:string;
  paypal_email:string;
  other_payment_details:string;
}

function paymentDetails(row:TradingName) {
  return [
    row.bank_name && `Bank: ${row.bank_name}`,
    row.bank_account_name && `Account name: ${row.bank_account_name}`,
    row.bank_bsb && `BSB: ${row.bank_bsb}`,
    row.bank_account_number && `Account: ${row.bank_account_number}`,
    row.paypal_email && `PayPal: ${row.paypal_email}`,
    row.other_payment_details,
  ].filter(Boolean).join('\n');
}

export function invoiceTradingNames() {
  const rows = getDatabase().prepare('SELECT * FROM trading_names WHERE is_active=1 OR id IN (SELECT trading_name_id FROM jobs)').all() as TradingName[];
  return rows.map(row=>({id:row.id,name:row.name,abn:row.abn,details:paymentDetails(row)}));
}

export function invoiceIssuer(jobId?:string) {
  const db=getDatabase();
  const company=db.prepare('SELECT name,trading_name,abn FROM company_settings LIMIT 1').get() as {name:string;trading_name:string;abn:string};
  const row=db.prepare(`SELECT * FROM trading_names WHERE id=coalesce((SELECT trading_name_id FROM jobs WHERE id=?),
    (SELECT id FROM trading_names WHERE is_default=1 AND is_active=1 LIMIT 1))`).get(jobId || null) as TradingName;
  const trading=row?.name || company.trading_name;
  const details=row && paymentDetails(row);
  return {
    companyDisplayName:trading && trading!==company.name ? `${company.name} trading as ${trading}` : company.name,
    displayAbn:row?.abn || company.abn,
    paymentDetailsHtml:details ? `<div class="notes" style="margin-top:20px"><strong>Payment details</strong><br>${escapeHtml(details).replaceAll('\n','<br>')}</div>` : '',
  };
}
