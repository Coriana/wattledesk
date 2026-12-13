import { downloadCsv } from '@/lib/csv';
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { format } from 'date-fns';
import { useBranding } from '@/contexts/BrandingContext';
import { useReportRange } from '@/hooks/useReportRange';
import { Progress } from '@/components/ui/progress';
import { CheckCircle2, XCircle, ArrowUpCircle, ArrowDownCircle } from 'lucide-react';

interface AccountSummary {
  id: string;
  name: string;
  totalTransactions: number;
  reconciledCount: number;
  unreconciledCount: number;
  reconciledAmount: number;
  unreconciledAmount: number;
  moneyIn: number;
  moneyOut: number;
  netCashFlow: number;
}

interface UnreconciledTransaction {
  id: string;
  date: string;
  description: string;
  amount: number;
  accountName: string;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export default function BankReconciliationReport() {
  const { startDate,endDate,setStartDate,setEndDate } = useReportRange();
  const [loading, setLoading] = useState(false);
  const [accounts, setAccounts] = useState<AccountSummary[]>([]);
  const [unreconciledTransactions, setUnreconciledTransactions] = useState<UnreconciledTransaction[]>([]);
  const [totals, setTotals] = useState({
    totalTransactions: 0,
    reconciledCount: 0,
    unreconciledCount: 0,
    moneyIn: 0,
    moneyOut: 0,
    netCashFlow: 0,
  });

  const { formatCurrency } = useBranding();

  const fetchReport = useCallback(async () => {
    setLoading(true);

    // Inactive accounts can still have statement entries in the selected period.
    const { data: bankAccounts } = await supabase
      .from('bank_accounts')
      .select('id, name');

    // Fetch all transactions in date range
    const { data: transactions } = await supabase
      .from('bank_transactions')
      .select('id, bank_account_id, date, description, amount, is_reconciled')
      .gte('date', startDate)
      .lte('date', endDate)
      .order('date', { ascending: false });

    // Process by account
    const accountMap = new Map<string, AccountSummary>();
    
    (bankAccounts || []).forEach(account => {
      accountMap.set(account.id, {
        id: account.id,
        name: account.name,
        totalTransactions: 0,
        reconciledCount: 0,
        unreconciledCount: 0,
        reconciledAmount: 0,
        unreconciledAmount: 0,
        moneyIn: 0,
        moneyOut: 0,
        netCashFlow: 0,
      });
    });

    const unreconciled: UnreconciledTransaction[] = [];

    (transactions || []).forEach(tx => {
      const account = accountMap.get(tx.bank_account_id);
      if (!account) return;

      account.totalTransactions++;
      
      if (tx.amount >= 0) {
        account.moneyIn += tx.amount;
      } else {
        account.moneyOut += Math.abs(tx.amount);
      }

      if (tx.is_reconciled) {
        account.reconciledCount++;
        account.reconciledAmount += Math.abs(tx.amount);
      } else {
        account.unreconciledCount++;
        account.unreconciledAmount += Math.abs(tx.amount);
        unreconciled.push({
          id: tx.id,
          date: tx.date,
          description: tx.description,
          amount: tx.amount,
          accountName: account.name,
        });
      }

      account.netCashFlow += tx.amount;
    });

    const accountList = Array.from(accountMap.values()).filter(a => a.totalTransactions > 0);

    // Calculate totals
    const totalStats = accountList.reduce(
      (acc, a) => ({
        totalTransactions: acc.totalTransactions + a.totalTransactions,
        reconciledCount: acc.reconciledCount + a.reconciledCount,
        unreconciledCount: acc.unreconciledCount + a.unreconciledCount,
        moneyIn: acc.moneyIn + a.moneyIn,
        moneyOut: acc.moneyOut + a.moneyOut,
        netCashFlow: acc.netCashFlow + a.netCashFlow,
      }),
      { totalTransactions: 0, reconciledCount: 0, unreconciledCount: 0, moneyIn: 0, moneyOut: 0, netCashFlow: 0 }
    );

    setAccounts(accountList);
    setUnreconciledTransactions(unreconciled.slice(0, 20)); // Show top 20
    setTotals(totalStats);
    setLoading(false);
  }, [startDate, endDate]);

  useEffect(() => {
    fetchReport();
  }, [fetchReport]);

  const reconciliationPercentage = totals.totalTransactions > 0
    ? (totals.reconciledCount / totals.totalTransactions) * 100
    : 0;

  function handleExportCsv() {
    const headers = ['Account', 'Total', 'Reconciled', 'Unreconciled', 'Money In', 'Money Out', 'Net Flow'];
    const rows = accounts.map((account) => [
      account.name,
      account.totalTransactions,
      account.reconciledCount,
      account.unreconciledCount,
      round2(account.moneyIn),
      round2(account.moneyOut),
      round2(account.netCashFlow),
    ]);

    downloadCsv(`bank-reconciliation-${startDate}-to-${endDate}.csv`, headers, rows);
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
      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-green-600 dark:text-green-400" />
              Reconciled
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-green-600 dark:text-green-400">{totals.reconciledCount}</div>
            <p className="text-xs text-muted-foreground">of {totals.totalTransactions} transactions</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
              <XCircle className="h-4 w-4 text-orange-600 dark:text-orange-400" />
              Unreconciled
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-orange-600 dark:text-orange-400">{totals.unreconciledCount}</div>
            <p className="text-xs text-muted-foreground">need attention</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
              <ArrowUpCircle className="h-4 w-4 text-green-600 dark:text-green-400" />
              Money In
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-green-600 dark:text-green-400">{formatCurrency(totals.moneyIn)}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
              <ArrowDownCircle className="h-4 w-4 text-red-600 dark:text-red-400" />
              Money Out
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-red-600 dark:text-red-400">{formatCurrency(totals.moneyOut)}</div>
          </CardContent>
        </Card>
      </div>

      {/* Reconciliation Progress */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center justify-between">
            <span>Reconciliation Progress</span>
            <span className="text-2xl font-bold">{reconciliationPercentage.toFixed(1)}%</span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <Progress aria-label="Transactions reconciled" aria-valuenow={Number(reconciliationPercentage.toFixed(1))} value={reconciliationPercentage} className="h-3" />
          <p className="text-sm text-muted-foreground mt-2">
            Net Cash Flow: <span className={totals.netCashFlow >= 0 ? 'text-green-600 dark:text-green-400 font-medium' : 'text-red-600 dark:text-red-400 font-medium'}>
              {formatCurrency(totals.netCashFlow)}
            </span>
          </p>
        </CardContent>
      </Card>

      {/* Account Breakdown */}
      <Card>
        <CardHeader>
          <CardTitle>By Account</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Account</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="text-right">Reconciled</TableHead>
                <TableHead className="text-right">Unreconciled</TableHead>
                <TableHead className="text-right">Money In</TableHead>
                <TableHead className="text-right">Money Out</TableHead>
                <TableHead className="text-right">Net Flow</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {accounts.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center text-muted-foreground">
                    No transactions in date range
                  </TableCell>
                </TableRow>
              ) : (
                accounts.map((account) => (
                  <TableRow key={account.id}>
                    <TableCell className="font-medium">{account.name}</TableCell>
                    <TableCell className="text-right">{account.totalTransactions}</TableCell>
                    <TableCell className="text-right text-green-600 dark:text-green-400">{account.reconciledCount}</TableCell>
                    <TableCell className="text-right text-orange-600 dark:text-orange-400">{account.unreconciledCount}</TableCell>
                    <TableCell className="text-right text-green-600 dark:text-green-400">{formatCurrency(account.moneyIn)}</TableCell>
                    <TableCell className="text-right text-red-600 dark:text-red-400">{formatCurrency(account.moneyOut)}</TableCell>
                    <TableCell className={`text-right font-medium ${account.netCashFlow >= 0 ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
                      {formatCurrency(account.netCashFlow)}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Unreconciled Transactions */}
      {unreconciledTransactions.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Unreconciled Transactions (Top 20)</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Account</TableHead>
                  <TableHead>Description</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {unreconciledTransactions.map((tx) => (
                  <TableRow key={tx.id}>
                    <TableCell>{format(new Date(tx.date), 'dd/MM/yyyy')}</TableCell>
                    <TableCell>{tx.accountName}</TableCell>
                    <TableCell className="max-w-xs truncate">{tx.description}</TableCell>
                    <TableCell className={`text-right ${tx.amount >= 0 ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
                      {formatCurrency(tx.amount)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
