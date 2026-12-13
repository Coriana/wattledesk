import { Link } from 'react-router-dom';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { displayDate, humanize } from '@/lib/formatting';

export interface QuickListData {
  outstandingInvoices?: { id: string; invoice_number: string; due_date: string | null; balance: number; client: string | null }[];
  openIssues?: { id: string; title: string; severity: string; status: string; client: string | null }[];
  lowStock?: { id: string; name: string; sku: string; current_stock: number; reorder_level: number }[];
  invoices?: { count: number };
  issues?: { open: number };
  stock?: { low: number };
}

interface QuickList {
  id: string;
  label: string;
  count: number;
  href: string;
  empty: string;
  rows: { id: string; href: string; title: string; detail: string; value: string }[];
}

export default function QuickLists({ data, formatCurrency }: { data: QuickListData; formatCurrency: (value: number) => string }) {
  const tabs: QuickList[] = [];
  if (data.outstandingInvoices) tabs.push({
    id: 'invoices', label: 'Invoices', count: data.invoices.count,
    href: '/invoices?status=sent%7Cpartially_paid%7Coverdue', empty: 'No outstanding invoices',
    rows: data.outstandingInvoices.map(invoice => ({
      id: invoice.id, href: `/invoices/${invoice.id}`, title: invoice.invoice_number,
      detail: [invoice.client, invoice.due_date && `Due ${displayDate(invoice.due_date)}`].filter(Boolean).join(' · '),
      value: formatCurrency(invoice.balance),
    })),
  });
  if (data.openIssues) tabs.push({
    id: 'issues', label: 'Issues', count: data.issues.open,
    href: '/issues?status=open%7Cin_progress', empty: 'No open issues',
    rows: data.openIssues.map(issue => ({
      id: issue.id, href: `/issues/${issue.id}`, title: issue.title,
      detail: [issue.client, humanize(issue.status)].filter(Boolean).join(' · '),
      value: humanize(issue.severity),
    })),
  });
  if (data.lowStock) tabs.push({
    id: 'stock', label: 'Low stock', count: data.stock.low,
    href: '/inventory?status=low_stock', empty: 'No low stock items',
    rows: data.lowStock.map(item => ({
      id: item.id, href: `/inventory/${item.id}`, title: item.name, detail: item.sku || '',
      value: `${item.current_stock} / ${item.reorder_level}`,
    })),
  });
  if (!tabs.length) return null;
  const initial = tabs.find(tab => tab.count > 0) ?? tabs[0];
  return <section className="panel">
    <div className="panel-heading"><h2 className="section-title">Quick review</h2></div>
    <Tabs defaultValue={initial.id}>
      <div className="px-4">
        <TabsList aria-label="Quick review">
          {tabs.map(tab => <TabsTrigger key={tab.id} value={tab.id} className="text-xs">
            {tab.label} <span className="ml-1 text-muted-foreground">{tab.count}</span>
          </TabsTrigger>)}
        </TabsList>
      </div>
      {tabs.map(tab => <TabsContent key={tab.id} value={tab.id} className="mt-0">
        {!tab.rows.length && <p className="border-t px-5 py-4 text-sm text-muted-foreground">{tab.empty}.</p>}
        {tab.rows.map(row => <Link key={row.id} to={row.href} className="flex items-center gap-3 border-t px-5 py-3 hover:bg-muted/60">
          <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{row.title}</span>{row.detail && <span className="block truncate text-xs text-muted-foreground">{row.detail}</span>}</span>
          <span className="shrink-0 text-right text-xs font-medium">{row.value}</span>
        </Link>)}
        <div className="flex flex-wrap justify-between gap-2 border-t px-5 py-3 text-xs">
          <Link className="quiet-link" to={tab.href}>View all {tab.label.toLowerCase()} →</Link>
          {tab.id === 'stock' && <span className="text-muted-foreground">On hand / reorder at</span>}
        </div>
      </TabsContent>)}
    </Tabs>
  </section>;
}
