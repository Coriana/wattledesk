import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import RecordTable from '@/components/data-table/RecordTable';
import { PageHeader } from '@/components/shared/Workspace';
import { usePermissions } from '@/contexts/PermissionContext';
import { destinations } from '@/lib/navigation';
import type { ComponentProps, ReactNode } from 'react';

export default function Directory({description,children,...props}: ComponentProps<typeof RecordTable> & {description:string;children?:ReactNode}) {
  const { canWrite } = usePermissions();
  const page = destinations.find(d=>d.resource===props.resource);
  return <div className="space-y-5">
    <PageHeader title={page.name} description={description}>
      {children}
      {canWrite(props.resource) && page.create && <Button asChild><Link to={`${page.href}/new`}><Plus />{page.create}</Link></Button>}
    </PageHeader>
    <RecordTable {...props} />
  </div>;
}
