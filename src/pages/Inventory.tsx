import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import Directory from '@/components/shared/Directory';
import { usePermissions } from '@/contexts/PermissionContext';

export default function Inventory() {
  const { canRead } = usePermissions();
  return <Directory resource="inventory" description="See stock on hand, reorder needs and pricing."
    columns={[['name','Item'],['sku','SKU','code'],['category','Category'],['current_stock','On hand','number'],['reorder_level','Reorder at','number'],['unit_cost','Cost','money'],['sales_price','Price','money'],['status','Status','badge']]}
    filters={{status:{'active|low_stock':'Active',low_stock:'Low stock',inactive:'Inactive'},category:{}}} empty="Create an item to start tracking stock.">
    {canRead('reports') && <Button variant="outline" asChild><Link to="/reports?report=inventory-valuation">Stock valuation</Link></Button>}
  </Directory>;
}
