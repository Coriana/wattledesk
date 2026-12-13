import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import Directory from '@/components/shared/Directory';
import { usePermissions } from '@/contexts/PermissionContext';

export default function Assets() {
  const { canRead } = usePermissions();
  return <Directory resource="assets" description="Track equipment, client assignments, warranties and rentals."
    columns={[['name','Asset'],['asset_tag','Tag','code'],['asset_type','Type'],['client','Client'],['availability','Assignment','badge'],['status','Status','badge'],['default_rental_rate','Rental rate','rate'],['warranty_end','Warranty ends','date']]}
    filters={{availability:{available:'Available',assigned:'Assigned'},status:{in_service:'In service',spare:'Spare',retired:'Retired'},asset_type:{}}} empty="Register equipment before assigning it to a job.">
    {canRead('reports') && <Button asChild variant="outline"><Link to="/reports?report=asset-register">Asset register</Link></Button>}
  </Directory>;
}
