import { downloadCsv } from '@/lib/csv';
import { useCallback, useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { supabase } from '@/integrations/supabase/client';
import { format } from 'date-fns';
import { useBranding } from '@/contexts/BrandingContext';
import { useReportRange } from '@/hooks/useReportRange';
import { dayKey } from '@/lib/formatting';
import { Link } from 'react-router-dom';

interface Invoice {
  id: string;
  invoice_number: string;
  issue_date: string;
  due_date: string;
  status: string;
  total: number;
  amount_paid: number;
  client_name: string;
  client_id: string;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export default function InvoiceSummaryReport() {
  const [loading, setLoading] = useState(true);
  const [allInvoices, setInvoices] = useState<Invoice[]>([]);
  const { startDate,endDate,setStartDate,setEndDate,statusFilter,setStatusFilter } = useReportRange();
  const invoices = allInvoices.filter(i=>statusFilter==='all' || i.status===statusFilter);

  const { formatCurrency } = useBranding();
  const balance = (i:{status:string;total:number;amount_paid:number})=>['sent','partially_paid','overdue'].includes(i.status)?Math.max(0,i.total-i.amount_paid):0;

  const getStatusBadge = (status: string) => {
    const variants: Record<string, 'default' | 'secondary' | 'destructive' | 'outline'> = {
      draft: 'secondary',
      sent: 'outline',
      paid: 'default',
      partially_paid: 'outline',
      overdue: 'destructive',
      void: 'secondary',
      written_off: 'secondary',
    };
    return <Badge variant={variants[status] || 'secondary'}>{status.replace('_', ' ')}</Badge>;
  };

  const fetchReport = useCallback(async () => {
    setLoading(true);
    
    const query = supabase
      .from('invoices')
      .select('id, invoice_number, issue_date, due_date, status, total, amount_paid, client_id, clients(id, name)')
      .gte('issue_date', startDate)
      .lte('issue_date', endDate)
      .order('issue_date', { ascending: false });

    const { data, error } = await query;

    if (error) {
      console.error('Error fetching invoices:', error);
      setLoading(false);
      return;
    }

    const mapped = data?.map(inv => ({
      id: inv.id,
      invoice_number: inv.invoice_number,
      issue_date: inv.issue_date,
      due_date: inv.due_date,
      status: ['sent','partially_paid'].includes(inv.status) && inv.due_date<dayKey() ? 'overdue' : inv.status,
      total: Number(inv.total) || 0,
      amount_paid: Number(inv.amount_paid) || 0,
      client_name: inv.clients?.name || 'Unknown',
      client_id: inv.client_id,
    })) || [];

    setInvoices(mapped);
    setLoading(false);
  }, [startDate, endDate]);

  useEffect(() => {
    fetchReport();
  }, [fetchReport]);

  const summary = {
    total: invoices.filter(i=>!['draft','void'].includes(i.status)).reduce((s, i) => s + i.total, 0),
    paid: invoices.reduce((s, i) => s + i.amount_paid, 0),
    outstanding: invoices.reduce((s, i) => s + balance(i), 0),
    count: invoices.length,
  };

  if (loading) return <div className="text-muted-foreground">Loading report...</div>;

  function handleExportCsv() {
    const headers = ['Invoice #', 'Client', 'Issue Date', 'Due Date', 'Status', 'Total', 'Paid', 'Outstanding'];
    const rows = invoices.map((inv) => [
      inv.invoice_number,
      inv.client_name,
      inv.issue_date,
      inv.due_date,
      inv.status,
      round2(inv.total),
      round2(inv.amount_paid),
      round2(balance(inv)),
    ]);

    downloadCsv(`invoice-summary-${startDate}-to-${endDate}.csv`, headers, rows);
  }

  return (
    <div className="space-y-6">
      <Button variant="outline" onClick={handleExportCsv} disabled={loading}>Export CSV</Button>
      <Card>
        <CardHeader>
          <CardTitle>Filters</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex gap-4 items-end flex-wrap">
            <div className="space-y-2">
              <Label htmlFor="range-start">Start Date</Label>
              <Input id="range-start" type="date" value={startDate} onChange={e => setStartDate(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="range-end">End Date</Label>
              <Input id="range-end" type="date" value={endDate} onChange={e => setEndDate(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>Status</Label>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger aria-label="Status" className="w-[150px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Statuses</SelectItem>
                  <SelectItem value="draft">Draft</SelectItem>
                  <SelectItem value="sent">Sent</SelectItem>
                  <SelectItem value="paid">Paid</SelectItem>
                  <SelectItem value="partially_paid">Partially Paid</SelectItem>
                  <SelectItem value="overdue">Overdue</SelectItem>
                  <SelectItem value="void">Void</SelectItem>
                  <SelectItem value="written_off">Written Off</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <Button onClick={fetchReport}>Generate Report</Button>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Total Invoices</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{summary.count}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Total Invoiced</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{formatCurrency(summary.total)}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Total Paid</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-green-600 dark:text-green-400">{formatCurrency(summary.paid)}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Outstanding</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-amber-600 dark:text-amber-400">{formatCurrency(summary.outstanding)}</div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Invoices</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Invoice #</TableHead>
                <TableHead>Client</TableHead>
                <TableHead>Issue Date</TableHead>
                <TableHead>Due Date</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="text-right">Paid</TableHead>
                <TableHead className="text-right">Outstanding</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {invoices.map(inv => (
                <TableRow key={inv.id}>
                  <TableCell>
                    <Link to={`/invoices/${inv.id}`} className="text-primary hover:underline font-medium">
                      {inv.invoice_number}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <Link to={`/clients/${inv.client_id}`} className="hover:underline">
                      {inv.client_name}
                    </Link>
                  </TableCell>
                  <TableCell>{format(new Date(inv.issue_date), 'dd/MM/yyyy')}</TableCell>
                  <TableCell>{format(new Date(inv.due_date), 'dd/MM/yyyy')}</TableCell>
                  <TableCell>{getStatusBadge(inv.status)}</TableCell>
                  <TableCell className="text-right">{formatCurrency(inv.total)}</TableCell>
                  <TableCell className="text-right text-green-600 dark:text-green-400">{formatCurrency(inv.amount_paid)}</TableCell>
                  <TableCell className="text-right text-warning">{formatCurrency(balance(inv))}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {invoices.length === 0 && <p className="text-center text-muted-foreground py-8">No invoices found.</p>}
        </CardContent>
      </Card>
    </div>
  );
}
