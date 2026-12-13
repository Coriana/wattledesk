import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import Directory from '@/components/shared/Directory';
import { usePermissions } from '@/contexts/PermissionContext';

export default function Vendors() {
  const {canRead} = usePermissions();
  return <Directory resource="vendors" description="Review supplier contacts, credit balances and spend."
    columns={[['name','Vendor'],['contact_name','Primary contact'],['contact_email','Email'],['contact_phone','Phone'],['credit_balance','Credit','money'],['spend','Spend','money'],['status','Status','badge']]}
    filters={{status:{active:'Active',inactive:'Inactive'}}} empty="Add a supplier before recording purchases.">
    {canRead('clients') && <Button asChild variant="outline"><Link to="/contacts">Contacts</Link></Button>}
    {canRead('reports') && canRead('purchases') && <Button asChild variant="outline"><Link to="/reports?report=vendor-spend">Spending report</Link></Button>}
  </Directory>;
}
