import { Button } from '@/components/ui/button';
import { downloadCsv } from '@/lib/csv';
import { useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Link } from 'react-router-dom';
import { differenceInCalendarDays, parseISO } from 'date-fns';
import { useBranding } from '@/contexts/BrandingContext';
import { displayDate } from '@/lib/formatting';

const ageRanges = [
  { max: 0, label: 'Current', variant: 'default', tone: 'text-success' },
  { max: 30, label: '1-30 Days', variant: 'outline', tone: 'text-warning' },
  { max: 60, label: '31-60 Days', variant: 'secondary', tone: 'text-warning' },
  { max: 90, label: '61-90 Days', variant: 'destructive', tone: 'text-destructive' },
  { max: Infinity, label: '91+ Days', variant: 'destructive', tone: 'text-destructive' },
] as const;

interface Receivable {
  id: string;
  invoice_number: string;
  client_name: string;
  issue_date: string;
  due_date: string;
  total: number;
  amount_paid: number;
  outstanding: number;
  days_overdue: number;
  bucket: typeof ageRanges[number];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export default function AgedReceivablesReport() {
  const [loading, setLoading] = useState(true);
  const [receivables, setReceivables] = useState<Receivable[]>([]);
  const { formatCurrency } = useBranding();

  async function fetchReport() {
    setLoading(true);

    // Fetch unpaid/partially paid invoices (excluding written_off and void)
    const { data: invoices } = await supabase
      .from('invoices')
      .select('id, invoice_number, issue_date, due_date, total, amount_paid, status, clients(name)')
      .in('status', ['sent', 'partially_paid', 'overdue'])
      .order('due_date', { ascending: true });

    const today = new Date();
    const receivableList: Receivable[] = [];

    (invoices || []).forEach(inv => {
      const outstanding = (inv.total || 0) - (inv.amount_paid || 0);
      if (outstanding <= 0) return;

      const daysOverdue = differenceInCalendarDays(today, parseISO(inv.due_date || inv.issue_date)) || 0;
      const bucket = ageRanges.find(range => daysOverdue <= range.max);

      receivableList.push({
        id: inv.id,
        invoice_number: inv.invoice_number,
        client_name: inv.clients?.name || 'Unknown',
        issue_date: inv.issue_date,
        due_date: inv.due_date,
        total: inv.total || 0,
        amount_paid: inv.amount_paid || 0,
        outstanding,
        days_overdue: daysOverdue,
        bucket,
      });
    });

    setReceivables(receivableList);
    setLoading(false);
  }

  useEffect(() => {
    fetchReport();
  }, []);

  if (loading) {
    return <div className="text-muted-foreground">Loading...</div>;
  }

  function handleExportCsv() {
    const headers = ['Invoice', 'Client', 'Issue Date', 'Due Date', 'Total', 'Paid', 'Outstanding', 'Aging Bucket', 'Days Overdue'];
    const rows = receivables.map((inv) => [
      inv.invoice_number,
      inv.client_name,
      inv.issue_date,
      inv.due_date,
      round2(inv.total),
      round2(inv.amount_paid),
      round2(inv.outstanding),
      inv.bucket.label,
      inv.days_overdue,
    ]);

    downloadCsv('aged-receivables.csv', headers, rows);
  }

  return (
    <div className="space-y-6">
      <Button variant="outline" onClick={handleExportCsv} disabled={loading}>Export CSV</Button>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6">
        {ageRanges.map(range => <Card key={range.label}>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">{range.label}</CardTitle>
          </CardHeader>
          <CardContent>
            <div className={`text-2xl font-bold ${range.tone}`}>
              {formatCurrency(receivables.reduce((sum, row) => row.bucket === range ? sum + row.outstanding : sum, 0))}
            </div>
          </CardContent>
        </Card>)}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Total Outstanding</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{formatCurrency(receivables.reduce((sum, row) => sum + row.outstanding, 0))}</div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Outstanding Invoices</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Invoice</TableHead>
                <TableHead>Client</TableHead>
                <TableHead>Issue Date</TableHead>
                <TableHead>Due Date</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="text-right">Paid</TableHead>
                <TableHead className="text-right">Outstanding</TableHead>
                <TableHead>Aging</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {receivables.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-center text-muted-foreground">
                    No outstanding receivables
                  </TableCell>
                </TableRow>
              ) : (
                receivables.map((inv) => (
                  <TableRow key={inv.id}>
                    <TableCell>
                      <Link to={`/invoices/${inv.id}`} className="font-medium hover:underline">
                        {inv.invoice_number}
                      </Link>
                    </TableCell>
                    <TableCell>{inv.client_name}</TableCell>
                    <TableCell>{displayDate(inv.issue_date)}</TableCell>
                    <TableCell>{displayDate(inv.due_date)}</TableCell>
                    <TableCell className="text-right">{formatCurrency(inv.total)}</TableCell>
                    <TableCell className="text-right">{formatCurrency(inv.amount_paid)}</TableCell>
                    <TableCell className="text-right font-medium">{formatCurrency(inv.outstanding)}</TableCell>
                    <TableCell>
                      <Badge variant={inv.bucket.variant}>
                        {inv.bucket.label}
                        {inv.days_overdue > 0 && ` (${inv.days_overdue}d)`}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
