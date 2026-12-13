import { useMutation } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import Directory from '@/components/shared/Directory';
import { useToast } from '@/hooks/use-toast';
import { usePermissions } from '@/contexts/PermissionContext';
import { supabase } from '@/integrations/supabase/client';
import { unwrap } from '@/lib/records';

export default function Issues() {
  const { canWrite } = usePermissions();
  const { toast } = useToast();
  const update = useMutation({
    mutationFn:async ({ids,status}:{ids:string[];status:string})=>unwrap(await supabase.from('issues')
      .update({status,resolved_at:status==='resolved'?new Date().toISOString():null}).in('id',ids)),
    onSuccess:()=>toast({title:'Issues updated'}),
    onError:err=>toast({title:'Could not update issues',description:err.message,variant:'destructive'}),
  });
  return <Directory resource="issues" selectionLimit={100} description="Triage requests by severity, due date and progress." initialSort="-created_at"
    columns={[['title','Issue'],['client','Client'],['severity','Severity','badge'],['status','Status','badge'],['due_date','Due','date'],['notes','Notes','number'],['created_at','Logged','date']]}
    filters={{status:{'open|in_progress':'Unresolved',open:'Open',in_progress:'In progress',resolved:'Resolved',closed:'Closed'},severity:{critical:'Critical',high:'High',medium:'Medium',low:'Low'}}}
    additionalFilters={['client','vendor_id']} empty="Log an issue and link it to a job or asset."
    bulk={(rows,refresh)=>canWrite('issues') && ['in_progress','resolved'].map(status=><Button variant="outline" size="sm" key={status}
      disabled={update.isPending} onClick={()=>update.mutate({ids:rows.map(r=>r.id),status},{onSuccess:refresh})}>{status==='resolved'?'Resolve':'Start work'}</Button>)} />;
}
