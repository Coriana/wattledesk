import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ErrorState, LoadingState, Metric } from '@/components/shared/Workspace';
import { useReportRange } from '@/hooks/useReportRange';
import { useAuth } from '@/contexts/AuthContext';
import { useBranding } from '@/contexts/BrandingContext';
import { usePermissions } from '@/contexts/PermissionContext';
import { downloadCsv } from '@/lib/csv';
import { workspace } from '@/lib/records';
import { cn } from '@/lib/utils';

type Breakdown = { name: string; amount: number }[];
interface ProfitLoss {
  income: number;
  expenses: number;
  purchases: number;
  badDebt: number;
  netProfit: number;
  clients: Breakdown;
  categories: Breakdown;
  vendors: Breakdown;
}

const reportDate = z.string().date();

export default function ProfitLossReport() {
  const [params, setParams] = useSearchParams();
  const { startDate, endDate, setStartDate, setEndDate } = useReportRange();
  const { user } = useAuth();
  const { formatCurrency } = useBranding();
  const { canRead, permissions } = usePermissions();
  const canReadPayments = canRead('payments');
  const received = params.get('basis') === 'cash';
  const basis = received ? 'cash' : 'accrual';
  const basisLabel = received ? 'Cash received' : 'Accrual';
  const validRange = reportDate.safeParse(startDate).success && reportDate.safeParse(endDate).success && startDate <= endDate;
  const canRun = validRange && (!received || canReadPayments);

  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ['profit-loss', user?.id, basis, startDate, endDate, permissions],
    enabled: Boolean(user) && canRun,
    retry: false,
    queryFn: () => workspace<ProfitLoss>('profit-loss', { basis, from: startDate, to: endDate }),
  });

  function handleBasisChange(value: string) {
    const next = new URLSearchParams(params);
    if (value === 'cash') next.set('basis', 'cash');
    else next.delete('basis');
    setParams(next, { replace: true });
  }

  const report = canRun && !error ? data : undefined;
  const incomeLabel = received ? 'Income received' : 'Income';
  const summary = report ? [
    { name: incomeLabel, amount: report.income },
    { name: 'Expenses', amount: report.expenses },
    { name: 'Purchases', amount: report.purchases },
    ...(!received ? [{ name: 'Bad Debt', amount: report.badDebt }] : []),
    { name: 'Net Profit', amount: report.netProfit },
  ] : [];
  const sections = report ? [
    { title: `${incomeLabel} by Client`, heading: 'Client', rows: report.clients, empty: 'No income recorded' },
    { title: 'Expenses by Category', heading: 'Category', rows: report.categories, empty: 'No expenses recorded' },
    { title: 'Purchases by Vendor', heading: 'Vendor', rows: report.vendors, empty: 'No purchases recorded' },
  ] : [];

  function handleExportCsv() {
    if (!report || isFetching) return;
    const rows = [
      ...sections.flatMap(({ title, rows }) => rows.map(item => [title, item.name, item.amount])),
      ...summary.map(item => ['Summary', item.name, item.amount]),
    ];
    downloadCsv(
      `profit-loss-${basis}-${startDate}-to-${endDate}.csv`,
      ['Section', 'Name', 'Amount', 'Basis', 'Start Date', 'End Date'],
      rows.map(row => [...row, basisLabel, startDate, endDate]),
    );
  }

  return (
    <div className="space-y-6">
      <Button variant="outline" className="print:hidden" onClick={handleExportCsv} disabled={!report || isFetching}>
        <Download className="h-4 w-4" />Export CSV
      </Button>
      <Card>
        <CardHeader>
          <CardTitle>Date Range and Basis</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-4">
            <div className="space-y-2">
              <Label htmlFor="range-start">Start Date</Label>
              <Input id="range-start" type="date" value={startDate} onChange={e => setStartDate(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="range-end">End Date</Label>
              <Input id="range-end" type="date" value={endDate} onChange={e => setEndDate(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="profit-loss-basis">Basis</Label>
              <select
                id="profit-loss-basis"
                aria-describedby="profit-loss-basis-help"
                value={basis}
                onChange={e => handleBasisChange(e.target.value)}
                className="block h-10 rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value="accrual">Accrual</option>
                <option value="cash" disabled={!canReadPayments}>Cash received</option>
              </select>
            </div>
            <Button className="print:hidden" onClick={() => void refetch()} disabled={!canRun || isFetching}>
              {isFetching ? 'Loading…' : 'Run Report'}
            </Button>
          </div>
          <div id="profit-loss-basis-help" className="space-y-1 text-sm text-muted-foreground">
            <p>{received
              ? 'Income uses recorded receipt dates and excludes internal client credit and the invoice tax share of receipts. Any overpayment is included as cash received. Bad debt does not affect this view.'
              : 'Income uses invoice issue dates, excludes drafts, voids and tax, and shows any written-off balance under Bad Debt in the invoice’s issue period.'}</p>
            <p>Purchases use the recorded payment date and amount before tax. Standalone expenses use the recorded date and amount; the expense ledger has no separate payment date or tax amount.</p>
            {!canReadPayments && <p>Cash received requires permission to read Payments.</p>}
          </div>
        </CardContent>
      </Card>

      {!validRange && <p role="alert" className="text-destructive">Enter valid dates with the start date on or before the end date.</p>}
      {canRun && error && <ErrorState message={`Could not run Profit & Loss: ${error.message}`} retry={() => void refetch()} />}
      {canRun && !error && !report && <LoadingState />}

      {report && (
        <>
          <div className={cn('grid grid-cols-2 gap-4', received ? 'lg:grid-cols-4' : 'lg:grid-cols-5')}>
            {summary.map(item => <Metric key={item.name} label={item.name} value={formatCurrency(item.amount)} />)}
          </div>
          <div className="grid gap-6 md:grid-cols-3">
            {sections.map(({ title, heading, rows, empty }) => (
              <Card key={title}>
                <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
                <CardContent>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{heading}</TableHead>
                        <TableHead className="text-right">Amount</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {rows.length ? rows.map(item => (
                        <TableRow key={item.name}>
                          <TableCell>{item.name}</TableCell>
                          <TableCell className="text-right">{formatCurrency(item.amount)}</TableCell>
                        </TableRow>
                      )) : (
                        <TableRow>
                          <TableCell colSpan={2} className="text-center text-muted-foreground">{empty}</TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
