import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import RecordTable from '@/components/data-table/RecordTable';
import { PageHeader } from '@/components/shared/Workspace';
import { usePermissions } from '@/contexts/PermissionContext';

export default function Clients() {
  const { canRead, canWrite } = usePermissions();
  return <div className="space-y-5">
    <PageHeader title="Clients" description="Contacts, relationships and work history.">
      {canRead('clients') && <Button asChild variant="outline"><Link to="/contacts">Contacts</Link></Button>}
      {canWrite('clients') && <Button asChild><Link to="/clients/new"><Plus />New client</Link></Button>}
    </PageHeader>
    <RecordTable resource="clients" summary="trading_name" columns={[
      ['name','Client'], ['contact','Primary contact'], ['email','Email'], ['phone','Phone'], ['status','Status','badge'],
    ]} filters={{ status: { active:'Active', inactive:'Inactive' } }} empty="Add your first client to start creating jobs and invoices." />
  </div>;
}
