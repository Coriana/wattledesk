import { downloadCsv } from '@/lib/csv';
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useBranding } from '@/contexts/BrandingContext';
import { useReportRange } from '@/hooks/useReportRange';

interface PLData {
  income: number;
  writtenOff: number;
  expenses: number;
  purchases: number;
  netProfit: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export default function ProfitLossReport() {
  const { startDate,endDate,setStartDate,setEndDate } = useReportRange();
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<PLData | null>(null);
  const [incomeByClient, setIncomeByClient] = useState<{ name: string; amount: number }[]>([]);
  const [expensesByCategory, setExpensesByCategory] = useState<{ category: string; amount: number }[]>([]);
  const [purchasesByVendor, setPurchasesByVendor] = useState<{ name: string; amount: number }[]>([]);

  const { formatCurrency } = useBranding();

  const fetchReport = useCallback(async () => {
    setLoading(true);

    // Accrual basis, excluding sales tax.
    const { data: invoices } = await supabase
      .from('invoices')
      .select('subtotal, status, client_id, clients(name)')
      .in('status', ['sent','overdue','paid','partially_paid','written_off'])
      .gte('issue_date', startDate)
      .lte('issue_date', endDate);

    // Fetch written off invoices (bad debt)
    const { data: writtenOffInvoices } = await supabase
      .from('invoices')
      .select('total, subtotal, amount_paid')
      .eq('status', 'written_off')
      .gte('issue_date', startDate)
      .lte('issue_date', endDate);

    // A purchase allocation is already included in the purchase amount.
    const { data: expenses } = await supabase
      .from('expenses')
      .select('amount, category')
      .is('purchase_id', null)
      .gte('date', startDate)
      .lte('date', endDate);

    // Fetch purchases (bills paid)
    const { data: purchases } = await supabase
      .from('purchases')
      .select('amount, vendor_name, vendor_id, vendors(name)')
      .gte('date', startDate)
      .lte('date', endDate);

    // Calculate totals
    const income = (invoices || []).reduce((sum, inv) => sum + (inv.subtotal || 0), 0);
    const writtenOff = (writtenOffInvoices || []).reduce((sum, inv) => sum + (inv.total ? inv.subtotal*Math.max(0,inv.total-inv.amount_paid)/inv.total : 0), 0);
    const totalExpenses = (expenses || []).reduce((sum, exp) => sum + (exp.amount || 0), 0);
    const totalPurchases = (purchases || []).reduce((sum, p) => sum + (p.amount || 0), 0);

    // Group income by client
    const clientMap = new Map<string, number>();
    (invoices || []).forEach(inv => {
      const clientName = inv.clients?.name || 'Unknown';
      clientMap.set(clientName, (clientMap.get(clientName) || 0) + (inv.subtotal || 0));
    });
    const clientBreakdown = Array.from(clientMap.entries())
      .map(([name, amount]) => ({ name, amount }))
      .sort((a, b) => b.amount - a.amount);

    // Group expenses by category
    const catMap = new Map<string, number>();
    (expenses || []).forEach(exp => {
      const cat = exp.category || 'Uncategorized';
      catMap.set(cat, (catMap.get(cat) || 0) + (exp.amount || 0));
    });
    const catBreakdown = Array.from(catMap.entries())
      .map(([category, amount]) => ({ category, amount }))
      .sort((a, b) => b.amount - a.amount);

    // Group purchases by vendor
    const vendorMap = new Map<string, number>();
    (purchases || []).forEach(p => {
      const vendorName = p.vendors?.name || p.vendor_name || 'Unknown';
      vendorMap.set(vendorName, (vendorMap.get(vendorName) || 0) + (p.amount || 0));
    });
    const vendorBreakdown = Array.from(vendorMap.entries())
      .map(([name, amount]) => ({ name, amount }))
      .sort((a, b) => b.amount - a.amount);

    setData({
      income,
      writtenOff,
      expenses: totalExpenses,
      purchases: totalPurchases,
      netProfit: income - totalExpenses - totalPurchases - writtenOff,
    });
    setIncomeByClient(clientBreakdown);
    setExpensesByCategory(catBreakdown);
    setPurchasesByVendor(vendorBreakdown);
    setLoading(false);
  }, [startDate, endDate]);

  useEffect(() => {
    fetchReport();
  }, [fetchReport]);

  function handleExportCsv() {
    if (!data) return;

    const headers = ['Section', 'Name', 'Amount'];
    const rows = [
      ...incomeByClient.map((item) => ['Income by Client', item.name, round2(item.amount)]),
      ...expensesByCategory.map((item) => ['Expenses by Category', item.category, round2(item.amount)]),
      ...purchasesByVendor.map((item) => ['Purchases by Vendor', item.name, round2(item.amount)]),
      ['Summary', 'Income', round2(data.income)],
      ['Summary', 'Expenses', round2(data.expenses)],
      ['Summary', 'Purchases', round2(data.purchases)],
      ['Summary', 'Bad Debt', round2(data.writtenOff)],
      ['Summary', 'Net Profit', round2(data.netProfit)],
    ];

    downloadCsv(`profit-loss-${startDate}-to-${endDate}.csv`, headers, rows);
  }

  return (
    <div className="space-y-6">
      <Button variant="outline" onClick={handleExportCsv} disabled={loading}>Export CSV</Button>
      <Card>
        <CardHeader>
          <CardTitle>Date Range</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex gap-4 items-end">
            <div className="space-y-2">
              <Label htmlFor="range-start">Start Date</Label>
              <Input id="range-start"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="range-end">End Date</Label>
              <Input id="range-end"
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </div>
            <Button onClick={fetchReport} disabled={loading}>
              {loading ? 'Loading...' : 'Run Report'}
            </Button>
          </div>
        </CardContent>
      </Card>

      {data && (
        <>
          <div className="grid gap-4 md:grid-cols-5">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">Income</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-green-600 dark:text-green-400">{formatCurrency(data.income)}</div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">Expenses</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-red-600 dark:text-red-400">{formatCurrency(data.expenses)}</div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">Purchases</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-red-600 dark:text-red-400">{formatCurrency(data.purchases)}</div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">Bad Debt</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-orange-600 dark:text-orange-400">{formatCurrency(data.writtenOff)}</div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">Net Profit</CardTitle>
              </CardHeader>
              <CardContent>
                <div className={`text-2xl font-bold ${data.netProfit >= 0 ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
                  {formatCurrency(data.netProfit)}
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-6 md:grid-cols-3">
            <Card>
              <CardHeader>
                <CardTitle>Income by Client</CardTitle>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Client</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {incomeByClient.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={2} className="text-center text-muted-foreground">
                          No income recorded
                        </TableCell>
                      </TableRow>
                    ) : (
                      incomeByClient.map((item, i) => (
                        <TableRow key={i}>
                          <TableCell>{item.name}</TableCell>
                          <TableCell className="text-right">{formatCurrency(item.amount)}</TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Expenses by Category</CardTitle>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Category</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {expensesByCategory.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={2} className="text-center text-muted-foreground">
                          No expenses recorded
                        </TableCell>
                      </TableRow>
                    ) : (
                      expensesByCategory.map((item, i) => (
                        <TableRow key={i}>
                          <TableCell>{item.category}</TableCell>
                          <TableCell className="text-right">{formatCurrency(item.amount)}</TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Purchases by Vendor</CardTitle>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Vendor</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {purchasesByVendor.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={2} className="text-center text-muted-foreground">
                          No purchases recorded
                        </TableCell>
                      </TableRow>
                    ) : (
                      purchasesByVendor.map((item, i) => (
                        <TableRow key={i}>
                          <TableCell>{item.name}</TableCell>
                          <TableCell className="text-right">{formatCurrency(item.amount)}</TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
