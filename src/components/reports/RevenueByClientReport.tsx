import { downloadCsv } from '@/lib/csv';
import { useCallback, useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { supabase } from '@/integrations/supabase/client';
import { useBranding } from '@/contexts/BrandingContext';
import { useReportRange } from '@/hooks/useReportRange';
import { Link } from 'react-router-dom';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';

interface ClientRevenue {
  client_id: string;
  client_name: string;
  invoice_count: number;
  total_revenue: number;
  paid_amount: number;
  outstanding: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export default function RevenueByClientReport() {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<ClientRevenue[]>([]);
  const { startDate,endDate,setStartDate,setEndDate } = useReportRange();
  const { formatCurrency } = useBranding();

  const fetchReport = useCallback(async () => {
    setLoading(true);
    
    const { data: invoices, error } = await supabase
      .from('invoices')
      .select('id, total, amount_paid, status, issue_date, client_id, clients(id, name)')
      .gte('issue_date', startDate)
      .lte('issue_date', endDate)
      .in('status',['sent','overdue','partially_paid','paid','written_off']);

    if (error) {
      console.error('Error fetching invoices:', error);
      setLoading(false);
      return;
    }

    const clientMap = new Map<string, ClientRevenue>();

    invoices?.forEach(inv => {
      const clientId = inv.client_id;
      const clientName = inv.clients?.name || 'Unknown';
      
      if (!clientMap.has(clientId)) {
        clientMap.set(clientId, {
          client_id: clientId,
          client_name: clientName,
          invoice_count: 0,
          total_revenue: 0,
          paid_amount: 0,
          outstanding: 0,
        });
      }
      
      const entry = clientMap.get(clientId)!;
      entry.invoice_count++;
      entry.total_revenue += Number(inv.total) || 0;
      entry.paid_amount += Number(inv.amount_paid) || 0;
      if (['sent','overdue','partially_paid'].includes(inv.status)) entry.outstanding += Math.max(0,inv.total-inv.amount_paid);
    });

    const sorted = Array.from(clientMap.values()).sort((a, b) => b.total_revenue - a.total_revenue);
    setData(sorted);
    setLoading(false);
  }, [startDate, endDate]);

  useEffect(() => {
    fetchReport();
  }, [fetchReport]);

  const totalRevenue = data.reduce((sum, c) => sum + c.total_revenue, 0);
  const chartData = data.slice(0, 10).map(c => ({
    name: c.client_name.length > 15 ? c.client_name.substring(0, 15) + '...' : c.client_name,
    revenue: c.total_revenue,
  }));

  if (loading) return <div className="text-muted-foreground">Loading report...</div>;

  function handleExportCsv() {
    const headers = ['Client', 'Invoices', 'Total Revenue', 'Paid', 'Outstanding', '% of Total'];
    const rows = data.map((row) => [
      row.client_name,
      row.invoice_count,
      round2(row.total_revenue),
      round2(row.paid_amount),
      round2(row.outstanding),
      round2(totalRevenue > 0 ? (row.total_revenue / totalRevenue) * 100 : 0),
    ]);

    if (data.length > 0) {
      rows.push([
        'Total',
        data.reduce((s, c) => s + c.invoice_count, 0),
        round2(totalRevenue),
        round2(data.reduce((s, c) => s + c.paid_amount, 0)),
        round2(data.reduce((s, c) => s + c.outstanding, 0)),
        100,
      ]);
    }

    downloadCsv(`revenue-by-client-${startDate}-to-${endDate}.csv`, headers, rows);
  }

  return (
    <div className="space-y-6">
      <Button variant="outline" onClick={handleExportCsv} disabled={loading}>Export CSV</Button>
      <Card>
        <CardHeader>
          <CardTitle>Date Range</CardTitle>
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
            <Button onClick={fetchReport}>Generate Report</Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Top 10 Clients by Revenue</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="h-[300px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis type="number" tickFormatter={(v) => formatCurrency(v)} tick={{ fill: 'hsl(var(--muted-foreground))' }} axisLine={{ stroke: 'hsl(var(--border))' }} tickLine={{ stroke: 'hsl(var(--border))' }} />
                <YAxis type="category" dataKey="name" width={120} tick={{ fill: 'hsl(var(--muted-foreground))' }} axisLine={{ stroke: 'hsl(var(--border))' }} tickLine={{ stroke: 'hsl(var(--border))' }} />
                <Tooltip cursor={{ fill: 'hsl(var(--muted))' }} contentStyle={{ backgroundColor: 'hsl(var(--popover))', borderColor: 'hsl(var(--border))' }} labelStyle={{ color: 'hsl(var(--popover-foreground))' }} itemStyle={{ color: 'hsl(var(--popover-foreground))' }} formatter={(v: number) => formatCurrency(v)} />
                <Bar dataKey="revenue" fill="hsl(var(--primary))" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Revenue by Client ({data.length} clients)</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Client</TableHead>
                <TableHead className="text-right">Invoices</TableHead>
                <TableHead className="text-right">Total Revenue</TableHead>
                <TableHead className="text-right">Paid</TableHead>
                <TableHead className="text-right">Outstanding</TableHead>
                <TableHead className="text-right">% of Total</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.map(row => (
                <TableRow key={row.client_id}>
                  <TableCell>
                    <Link to={`/clients/${row.client_id}`} className="text-primary hover:underline">
                      {row.client_name}
                    </Link>
                  </TableCell>
                  <TableCell className="text-right">{row.invoice_count}</TableCell>
                  <TableCell className="text-right font-medium">{formatCurrency(row.total_revenue)}</TableCell>
                  <TableCell className="text-right text-green-600 dark:text-green-400">{formatCurrency(row.paid_amount)}</TableCell>
                  <TableCell className="text-right text-amber-600 dark:text-amber-400">{formatCurrency(row.outstanding)}</TableCell>
                  <TableCell className="text-right">{totalRevenue > 0 ? ((row.total_revenue / totalRevenue) * 100).toFixed(1) : 0}%</TableCell>
                </TableRow>
              ))}
              {data.length > 0 && (
                <TableRow className="font-bold bg-muted/50">
                  <TableCell>Total</TableCell>
                  <TableCell className="text-right">{data.reduce((s, c) => s + c.invoice_count, 0)}</TableCell>
                  <TableCell className="text-right">{formatCurrency(totalRevenue)}</TableCell>
                  <TableCell className="text-right text-green-600 dark:text-green-400">{formatCurrency(data.reduce((s, c) => s + c.paid_amount, 0))}</TableCell>
                  <TableCell className="text-right text-amber-600 dark:text-amber-400">{formatCurrency(data.reduce((s, c) => s + c.outstanding, 0))}</TableCell>
                  <TableCell className="text-right">100%</TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
          {data.length === 0 && <p className="text-center text-muted-foreground py-8">No invoices found for the selected period.</p>}
        </CardContent>
      </Card>
    </div>
  );
}
