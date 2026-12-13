import type Database from 'better-sqlite3';

type Named = { name: string };

type InvoiceAmounts = {
  subtotal: number | null;
  total: number | null;
  clients?: Named | null;
};

export type AccrualInvoice = InvoiceAmounts & {
  issue_date: string;
  status: string;
  amount_paid: number | null;
};

export type CashReceipt = {
  invoice_id: string;
  date: string;
  method: string | null;
  amount: number;
  invoices?: (InvoiceAmounts & { tax_total: number | null }) | null;
};

export type ReportExpense = {
  date: string;
  purchase_id: string | null;
  category: string | null;
  amount: number;
};

export type ReportPurchase = {
  date: string;
  amount: number;
  vendor_name: string | null;
  vendors?: Named | null;
};

const accrualStatuses = ['sent', 'overdue', 'paid', 'partially_paid', 'written_off'];

type Revenue = { basis: 'accrual'; invoices: AccrualInvoice[] } | { basis: 'cash'; payments: CashReceipt[] };
type Breakdown = { name: string; amount: number }[];

const cents = (amount: number | null) => Math.round((amount ?? 0) * 100);

function addAmount(groups: Map<string, number>, name: string, amount: number) {
  groups.set(name, (groups.get(name) ?? 0) + amount);
}

function breakdown(groups: Map<string, number>): Breakdown {
  return Array.from(groups, ([name, amount]) => ({ name, amount: amount / 100 }))
    .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
}

function total(groups: Map<string, number>) {
  let sum = 0;
  for (const amount of groups.values()) sum += amount;
  return sum;
}

function receivedByClient(payments: CashReceipt[], from: string, to: string) {
  const byInvoice = new Map<string, { before: number; during: number; invoice: CashReceipt['invoices'] }>();
  for (const payment of payments) {
    if (payment.method === 'credit' || payment.date > to) continue;
    const amounts = byInvoice.get(payment.invoice_id) ?? { before: 0, during: 0, invoice: payment.invoices };
    if (payment.date < from) amounts.before += cents(payment.amount);
    else amounts.during += cents(payment.amount);
    amounts.invoice ??= payment.invoices;
    byInvoice.set(payment.invoice_id, amounts);
  }

  const byClient = new Map<string, number>();
  for (const { before, during, invoice } of byInvoice.values()) {
    if (during === 0) continue;
    if (!invoice) throw new Error('Could not load invoice details for one or more receipts.');
    const gross = cents(invoice.total);
    const tax = invoice.tax_total == null ? gross - cents(invoice.subtotal) : cents(invoice.tax_total);
    // Compare cumulative amounts at the period boundaries. This allocates tax to
    // partial receipts, without rounding twice or taxing receipts above invoice value.
    const taxOnReceived = (received: number) => gross > 0
      ? Math.round(tax * Math.min(gross, Math.max(0, received)) / gross)
      : 0;
    const taxReceived = taxOnReceived(before + during) - taxOnReceived(before);
    addAmount(byClient, invoice.clients?.name || 'Unknown', during - taxReceived);
  }
  return byClient;
}

export function calculateProfitLoss(
  revenue: Revenue,
  expenses: ReportExpense[],
  purchases: ReportPurchase[],
  from: string,
  to: string,
) {
  const inRange = (date: string) => from <= date && date <= to;
  const clients = revenue.basis === 'cash' ? receivedByClient(revenue.payments, from, to) : new Map<string, number>();
  const categories = new Map<string, number>();
  const vendors = new Map<string, number>();
  let badDebt = 0;

  if (revenue.basis === 'accrual') {
    for (const invoice of revenue.invoices) {
      if (!inRange(invoice.issue_date) || !accrualStatuses.includes(invoice.status)) continue;
      const net = cents(invoice.subtotal);
      const gross = cents(invoice.total);
      addAmount(clients, invoice.clients?.name || 'Unknown', net);
      if (invoice.status === 'written_off' && gross > 0) {
        badDebt += Math.round(net * Math.max(0, gross - cents(invoice.amount_paid)) / gross);
      }
    }
  }

  for (const expense of expenses) {
    // A linked expense is the job's share of a purchase already in the ledger.
    if (expense.purchase_id == null && inRange(expense.date)) {
      addAmount(categories, expense.category || 'Uncategorized', cents(expense.amount));
    }
  }
  for (const purchase of purchases) {
    if (inRange(purchase.date)) {
      addAmount(vendors, purchase.vendors?.name || purchase.vendor_name || 'Unknown', cents(purchase.amount));
    }
  }

  const income = total(clients);
  const expenseCost = total(categories);
  const purchaseCost = total(vendors);
  return {
    income: income / 100,
    expenses: expenseCost / 100,
    purchases: purchaseCost / 100,
    badDebt: badDebt / 100,
    netProfit: (income - expenseCost - purchaseCost - badDebt) / 100,
    clients: breakdown(clients),
    categories: breakdown(categories),
    vendors: breakdown(vendors),
  };
}

// Only the breakdown goes over the wire. For a cash report, earlier receipts
// matter for tax rounding only on invoices with payments in the chosen range.
export function loadProfitLoss(
  db: Database.Database,
  read: Set<string>,
  basis: 'cash' | 'accrual',
  from: string,
  to: string,
) {
  const clientName = read.has('clients') ? 'c.name' : 'NULL';
  const clientJoin = read.has('clients') ? 'LEFT JOIN clients c ON c.id=i.client_id' : '';
  const dates = { from, to };
  let revenue: Revenue;
  if (basis === 'cash') {
    type ReceiptRow = Omit<CashReceipt, 'invoices'> & {
      invoice: string | null; client: string | null; subtotal: number; total: number; tax_total: number;
    };
    const receipts = db.prepare(`
      WITH paid_in_period AS (
        SELECT DISTINCT invoice_id FROM payments
        WHERE date BETWEEN @from AND @to AND coalesce(method,'') != 'credit'
      )
      SELECT p.invoice_id,p.date,p.amount,p.method,i.id AS invoice,i.total,i.subtotal,i.tax_total,${clientName} AS client
      FROM paid_in_period s JOIN payments p ON p.invoice_id=s.invoice_id
      LEFT JOIN invoices i ON i.id=p.invoice_id ${clientJoin}
      WHERE p.date<=@to AND coalesce(p.method,'') != 'credit'
    `).all(dates) as ReceiptRow[];
    revenue = {
      basis,
      payments: receipts.map(({ invoice, total, subtotal, tax_total, client, ...receipt }) => ({
        ...receipt, invoices: invoice ? { total, subtotal, tax_total, clients: { name: client } } : null,
      })),
    };
  } else {
    const invoices = db.prepare(`
      SELECT i.issue_date,i.status,i.subtotal,i.total,i.amount_paid,${clientName} AS client
      FROM invoices i ${clientJoin} WHERE i.issue_date BETWEEN @from AND @to
    `).all(dates) as (AccrualInvoice & { client: string | null })[];
    revenue = { basis, invoices: invoices.map(({ client, ...invoice }) => ({ ...invoice, clients: { name: client } })) };
  }
  const expenses = db.prepare(`
    SELECT date,amount,category,purchase_id FROM expenses
    WHERE purchase_id IS NULL AND date BETWEEN @from AND @to
  `).all(dates) as ReportExpense[];
  const purchases = db.prepare(`
    SELECT p.date,p.amount,${read.has('vendors') ? 'coalesce(v.name,p.vendor_name)' : 'p.vendor_name'} AS vendor_name
    FROM purchases p ${read.has('vendors') ? 'LEFT JOIN vendors v ON v.id=p.vendor_id' : ''}
    WHERE p.date BETWEEN @from AND @to
  `).all(dates) as ReportPurchase[];
  return calculateProfitLoss(revenue, expenses, purchases, from, to);
}
