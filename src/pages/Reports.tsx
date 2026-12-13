import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { startOfMonth, startOfQuarter, startOfYear } from 'date-fns';
import { Bookmark, Printer, Star } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/shared/Workspace';
import { usePreference } from '@/hooks/usePreference';
import { useReportRange } from '@/hooks/useReportRange';
import { usePermissions } from '@/contexts/PermissionContext';
import { dayKey, humanize } from '@/lib/formatting';
import { 
  DollarSign, 
  Briefcase, 
  Clock, 
  Users, 
  FileText, 
  Package, 
  HardDrive,
  TrendingUp,
  Boxes,
  Landmark,
  BarChart3,
  Building2,
  Receipt
} from 'lucide-react';
import ProfitLossReport from '@/components/reports/ProfitLossReport';
import JobProfitLossReport from '@/components/reports/JobProfitLossReport';
import AgedReceivablesReport from '@/components/reports/AgedReceivablesReport';
import RevenueByClientReport from '@/components/reports/RevenueByClientReport';
import InvoiceSummaryReport from '@/components/reports/InvoiceSummaryReport';
import TimeByJobReport from '@/components/reports/TimeByJobReport';
import InventoryValuationReport from '@/components/reports/InventoryValuationReport';
import AssetRegisterReport from '@/components/reports/AssetRegisterReport';
import BankReconciliationReport from '@/components/reports/BankReconciliationReport';
import VendorSpendReport from '@/components/reports/VendorSpendReport';
import GSTSummaryReport from '@/components/reports/GSTSummaryReport';

interface ReportCard {
  id: string;
  name: string;
  description: string;
  icon: React.ReactNode;
  category: string;
}

const reports: ReportCard[] = [
  // Financial
  { id: 'pl', name: 'Profit & Loss', description: 'Accrual or cash-received income, expenses, purchases, and net profit for a date range', icon: <DollarSign className="h-5 w-5" />, category: 'financial' },
  { id: 'jobpl', name: 'Job Profitability', description: 'Revenue vs costs breakdown by job with drill-down', icon: <Briefcase className="h-5 w-5" />, category: 'financial' },
  { id: 'ar', name: 'Aged Receivables', description: 'Outstanding invoices grouped by age', icon: <Clock className="h-5 w-5" />, category: 'financial' },
  { id: 'vendor-spend', name: 'Spending by Vendor', description: 'Total purchases breakdown by vendor', icon: <Building2 className="h-5 w-5" />, category: 'financial' },
  { id: 'gst-summary', name: 'GST Summary', description: 'GST collected vs paid for BAS preparation', icon: <Receipt className="h-5 w-5" />, category: 'financial' },
  // Sales
  { id: 'revenue-client', name: 'Revenue by Client', description: 'Total revenue breakdown by client', icon: <Users className="h-5 w-5" />, category: 'sales' },
  { id: 'invoice-summary', name: 'Invoice Summary', description: 'All invoices with status and payment details', icon: <FileText className="h-5 w-5" />, category: 'sales' },
  // Operations
  { id: 'time-job', name: 'Time by Job', description: 'Billable and non-billable hours per job', icon: <BarChart3 className="h-5 w-5" />, category: 'operations' },
  // Inventory
  { id: 'inventory-valuation', name: 'Inventory Valuation', description: 'Current stock levels and total value', icon: <Boxes className="h-5 w-5" />, category: 'inventory' },
  // Assets
  { id: 'asset-register', name: 'Asset Register', description: 'Asset cost, location, age and warranty coverage', icon: <HardDrive className="h-5 w-5" />, category: 'assets' },
  // Banking
  { id: 'bank-reconciliation', name: 'Bank Reconciliation', description: 'Reconciled vs unreconciled transactions and cash flow', icon: <Landmark className="h-5 w-5" />, category: 'banking' },
];

const categories = [
  { id: 'financial', name: 'Financial', icon: <Landmark className="h-4 w-4" /> },
  { id: 'sales', name: 'Sales', icon: <TrendingUp className="h-4 w-4" /> },
  { id: 'operations', name: 'Operations', icon: <BarChart3 className="h-4 w-4" /> },
  { id: 'inventory', name: 'Inventory', icon: <Package className="h-4 w-4" /> },
  { id: 'assets', name: 'Assets', icon: <HardDrive className="h-4 w-4" /> },
  { id: 'banking', name: 'Banking', icon: <Landmark className="h-4 w-4" /> },
];

export default function Reports() {
  const [params,setParams] = useSearchParams();
  const [query,setQuery] = useState('');
  const [saved,setSaved] = usePreference<string[]>('reports',[]);
  const { startDate, endDate } = useReportRange();
  const { canRead } = usePermissions();
  const requirements = {
    pl:['reports','invoices','expenses','purchases'],jobpl:['reports','jobs','invoices','inventory','expenses'],ar:['invoices'],
    'vendor-spend':['purchases'],'gst-summary':['invoices','purchases'],'revenue-client':['invoices','clients'],
    'invoice-summary':['invoices'],'time-job':['jobs'],'inventory-valuation':['inventory'],'asset-register':['assets'],'bank-reconciliation':['banking'],
  };
  const allowed = reports.filter(r=>requirements[r.id].every(resource=>canRead(resource)));
  const report = allowed.find(r=>r.id===params.get('report'));
  const selectedReport = report?.id;
  const bookmarkParams = new URLSearchParams(params);
  if (selectedReport === 'pl') {
    bookmarkParams.set('from', startDate);
    bookmarkParams.set('to', endDate);
    if (bookmarkParams.get('basis') !== 'cash') bookmarkParams.delete('basis');
    bookmarkParams.sort();
  }
  const bookmark = bookmarkParams.toString();
  const activeBookmark = saved.find(view => view === bookmark || view === params.toString());
  const ranged = !['ar','jobpl','inventory-valuation','asset-register'].includes(selectedReport);
  const renderReport = () => {
    switch (selectedReport) {
      case 'pl':
        return <ProfitLossReport />;
      case 'jobpl':
        return <JobProfitLossReport />;
      case 'ar':
        return <AgedReceivablesReport />;
      case 'revenue-client':
        return <RevenueByClientReport />;
      case 'invoice-summary':
        return <InvoiceSummaryReport />;
      case 'time-job':
        return <TimeByJobReport />;
      case 'inventory-valuation':
        return <InventoryValuationReport />;
      case 'asset-register':
        return <AssetRegisterReport />;
      case 'bank-reconciliation':
        return <BankReconciliationReport />;
      case 'vendor-spend':
        return <VendorSpendReport />;
      case 'gst-summary':
        return <GSTSummaryReport />;
      default:
        return null;
    }
  };

  if (selectedReport) {
    return (
      <div className="space-y-6">
        <Link className="quiet-link print:hidden" to="/reports">← Reports</Link>
        <PageHeader title={report.name} description={report.description}>
          <Button variant="outline" onClick={() => setSaved(activeBookmark ? saved.filter(view => view !== activeBookmark) : [...saved, bookmark])}>
            <Bookmark />{activeBookmark ? 'Remove bookmark' : 'Bookmark'}
          </Button>
          <Button variant="outline" onClick={()=>window.print()}><Printer />Print</Button>
        </PageHeader>
        {ranged && <div className="flex flex-wrap gap-2 print:hidden">
          {Object.entries({'Month to date':startOfMonth,'Quarter to date':startOfQuarter,'Year to date':startOfYear}).map(([name,start])=>
            <Button key={name} variant="outline" size="sm" onClick={()=>setParams({...Object.fromEntries(params),from:dayKey(start(new Date())),to:dayKey()})}>{name}</Button>)}
        </div>}
        <div key={selectedReport === 'pl' ? 'pl' : `${selectedReport}:${params.get('from')}:${params.get('to')}`} className="report-body">{renderReport()}</div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Reports" description="Explore financial and operational results.">
        <Input aria-label="Search reports" placeholder="Search reports…" value={query} onChange={e=>setQuery(e.target.value)} />
      </PageHeader>
      {!!saved.length && <div className="flex flex-wrap gap-2">{saved.map(view=>{
        const p = new URLSearchParams(view);
        const r = allowed.find(i=>i.id===p.get('report'));
        const status = p.get('status');
        const basis = r?.id === 'pl' ? (p.get('basis') === 'cash' ? 'Cash received' : 'Accrual') : '';
        const label = [r?.name, basis, status && humanize(status), p.get('type'), p.get('from'), p.get('to')].filter(Boolean).join(' · ');
        return r && <Button key={view} variant="outline" className="h-auto whitespace-normal text-left" asChild>
          <Link to={`?${view}`}><Star />{label}</Link>
        </Button>;
      })}</div>}

      {categories.map(category => {
        const categoryReports = allowed.filter(r => r.category === category.id && `${r.name} ${r.description}`.toLowerCase().includes(query.toLowerCase()));
        if (categoryReports.length === 0) return null;
        
        return (
          <div key={category.id} className="space-y-4">
            <div className="flex items-center gap-2">
              {category.icon}
              <h2 className="text-xl font-semibold">{category.name}</h2>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {categoryReports.map(report => (
                <Link className="panel flex items-start gap-3 p-5 hover:border-primary" key={report.id} to={`?report=${report.id}`}>
                  <span className="rounded-lg bg-accent p-2 text-accent-foreground">{report.icon}</span>
                  <div><h3 className="section-title">{report.name}</h3><p className="mt-1 text-[13px] text-muted-foreground">{report.description}</p></div>
                </Link>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
