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
import { Link } from 'react-router-dom';
import { Bar, BarChart, XAxis, YAxis, Tooltip } from 'recharts';
import { ChartContainer, ChartTooltipContent } from '@/components/ui/chart';

interface VendorSpend {
  id: string | null;
  name: string;
  purchaseCount: number;
  totalAmount: number;
  percentage: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export default function VendorSpendReport() {
  const { startDate,endDate,setStartDate,setEndDate } = useReportRange();
  const [loading, setLoading] = useState(false);
  const [vendors, setVendors] = useState<VendorSpend[]>([]);
  const [totals, setTotals] = useState({ totalSpend: 0, vendorCount: 0, purchaseCount: 0 });

  const { formatCurrency } = useBranding();

  const fetchReport = useCallback(async () => {
    setLoading(true);

    // Fetch purchases with vendor info
    const { data: purchases } = await supabase
      .from('purchases')
      .select('id, vendor_id, vendor_name, total, vendors(id, name)')
      .gte('date', startDate)
      .lte('date', endDate);

    // Aggregate by vendor
    const vendorMap = new Map<string, VendorSpend>();

    (purchases || []).forEach(purchase => {
      const vendorName = purchase.vendors?.name || purchase.vendor_name || 'Uncategorized';
      const vendorId = purchase.vendor_id || `unlisted:${vendorName}`;
      
      if (!vendorMap.has(vendorId)) {
        vendorMap.set(vendorId, {
          id: purchase.vendor_id,
          name: vendorName,
          purchaseCount: 0,
          totalAmount: 0,
          percentage: 0,
        });
      }
      
      const vendor = vendorMap.get(vendorId)!;
      vendor.purchaseCount++;
      vendor.totalAmount += purchase.total || 0;
    });

    const totalSpend = Array.from(vendorMap.values()).reduce((sum, v) => sum + v.totalAmount, 0);

    // Calculate percentages and sort
    const vendorList = Array.from(vendorMap.values())
      .map(v => ({
        ...v,
        percentage: totalSpend > 0 ? (v.totalAmount / totalSpend) * 100 : 0,
      }))
      .sort((a, b) => b.totalAmount - a.totalAmount);

    setVendors(vendorList);
    setTotals({
      totalSpend,
      vendorCount: vendorList.length,
      purchaseCount: (purchases || []).length,
    });
    setLoading(false);
  }, [startDate, endDate]);

  useEffect(() => {
    fetchReport();
  }, [fetchReport]);

  const chartData = vendors.slice(0, 10).map(v => ({
    name: v.name.length > 15 ? v.name.substring(0, 15) + '...' : v.name,
    spend: v.totalAmount,
  }));

  const chartConfig = {
    spend: {
      label: 'Spend',
      color: 'hsl(var(--primary))',
    },
  };

  function handleExportCsv() {
    const headers = ['Vendor', 'Purchases', 'Total Amount', '% of Total'];
    const rows = vendors.map((vendor) => [
      vendor.name,
      vendor.purchaseCount,
      round2(vendor.totalAmount),
      round2(vendor.percentage),
    ]);

    if (vendors.length > 0) {
      rows.push(['Total', totals.purchaseCount, round2(totals.totalSpend), 100]);
    }

    downloadCsv(`vendor-spend-${startDate}-to-${endDate}.csv`, headers, rows);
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

      {/* Summary Cards */}
      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Total Spend</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-red-600 dark:text-red-400">{formatCurrency(totals.totalSpend)}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Vendors</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{totals.vendorCount}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Purchases</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{totals.purchaseCount}</div>
          </CardContent>
        </Card>
      </div>

      {/* Top Vendors Chart */}
      {chartData.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Top 10 Vendors by Spend</CardTitle>
          </CardHeader>
          <CardContent>
            <ChartContainer config={chartConfig} className="aspect-auto h-[300px] w-full min-w-0">
              <BarChart data={chartData} layout="vertical" margin={{right:30}}>
                <XAxis type="number" tickFormatter={(value) => formatCurrency(value)} minTickGap={20} />
                <YAxis type="category" dataKey="name" width={105} />
                <Tooltip cursor={{ fill: 'hsl(var(--muted))' }} content={<ChartTooltipContent formatter={value=>formatCurrency(Number(value))} />} />
                <Bar dataKey="spend" fill="var(--color-spend)" radius={4} maxBarSize={28} />
              </BarChart>
            </ChartContainer>
          </CardContent>
        </Card>
      )}

      {/* Vendor Table */}
      <Card>
        <CardHeader>
          <CardTitle>Spending by Vendor</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Vendor</TableHead>
                <TableHead className="text-right">Purchases</TableHead>
                <TableHead className="text-right">Total Amount</TableHead>
                <TableHead className="text-right">% of Total</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {vendors.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={4} className="text-center text-muted-foreground">
                    No purchases in date range
                  </TableCell>
                </TableRow>
              ) : (
                <>
                  {vendors.map((vendor, i) => (
                    <TableRow key={vendor.id || i}>
                      <TableCell>
                        {vendor.id ? (
                          <Link to={`/vendors/${vendor.id}`} className="font-medium hover:underline">
                            {vendor.name}
                          </Link>
                        ) : (
                          <span className="text-muted-foreground">{vendor.name}</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right">{vendor.purchaseCount}</TableCell>
                      <TableCell className="text-right">{formatCurrency(vendor.totalAmount)}</TableCell>
                      <TableCell className="text-right">{vendor.percentage.toFixed(1)}%</TableCell>
                    </TableRow>
                  ))}
                  <TableRow className="font-bold border-t-2">
                    <TableCell>Total</TableCell>
                    <TableCell className="text-right">{totals.purchaseCount}</TableCell>
                    <TableCell className="text-right">{formatCurrency(totals.totalSpend)}</TableCell>
                    <TableCell className="text-right">100%</TableCell>
                  </TableRow>
                </>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
