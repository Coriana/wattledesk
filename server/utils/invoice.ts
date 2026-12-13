import { getDatabase } from '../db/database.js';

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

export function invoiceIssuer(tradingNameId: string | null | undefined, company: { name?: string; trading_name?: string; abn?: string }) {
  const tradingName = getDatabase().prepare(`
    SELECT * FROM trading_names
    WHERE id = coalesce(?, (SELECT id FROM trading_names WHERE is_default = 1 AND is_active = 1 LIMIT 1))
  `).get(tradingNameId ?? null) as TradingName | undefined;
  const companyName = company.name || 'WattleDesk';
  const trading = tradingName?.name || company.trading_name;
  return {
    tradingName: tradingName ?? null,
    companyDisplayName: trading && trading !== companyName ? `${companyName} trading as ${trading}` : companyName,
    displayAbn: tradingName?.abn || company.abn || null,
    paymentDetails: tradingName ? paymentDetails(tradingName) : '',
  };
}
