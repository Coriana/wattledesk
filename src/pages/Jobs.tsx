import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import RecordTable from '@/components/data-table/RecordTable';
import { PageHeader } from '@/components/shared/Workspace';
import { usePermissions } from '@/contexts/PermissionContext';

export default function Jobs() {
  const { canRead, canWrite } = usePermissions();
  return <div className="space-y-5">
    <PageHeader title="Jobs" description="Track work, costs and billing.">
      {canWrite('jobs') && <Button asChild><Link to="/jobs/new"><Plus />New job</Link></Button>}
    </PageHeader>
    <RecordTable resource="jobs" initialSort="-created_at" summary="job_number" columns={[
      ['name','Job'], ['client','Client'], ['status','Status','badge'], ['budget','Budget','money'], ['end_date','Due','date'],
    ]} filters={{
      status: { prospect:'Prospect',active:'Active',on_hold:'On hold',complete:'Complete',archived:'Archived' },
      ...(canRead('invoices') && { ready: { '1':'Ready to bill' } }),
    }} additionalFilters={['client']}
      rowActions={canWrite('jobs') ? row => <Button size="sm" variant="ghost" asChild><Link to={`/jobs/${row.id}?tab=time&add=time`}>Log time</Link></Button> : undefined}
      empty="Create a job to start tracking time and expenses." />
  </div>;
}
