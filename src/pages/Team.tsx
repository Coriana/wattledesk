import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Shield, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import Directory from '@/components/shared/Directory';
import { Field, Picker } from '@/components/shared/Editor';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { usePermissions } from '@/contexts/PermissionContext';
import { accountRequest } from '@/lib/account';
import { workspace } from '@/lib/records';
import type { RecordRow } from '@/components/data-table/RecordTable';

export default function Team() {
  const {user} = useAuth();
  const {canWrite,isOwner} = usePermissions();
  const {toast} = useToast();
  const cache = useQueryClient();
  const [member,setMember] = useState<RecordRow>();
  const [invite,setInvite] = useState(false);
  const [role,setRole] = useState('');
  const writable = canWrite('team');
  const {data:roles=[]} = useQuery({
    queryKey:['team-roles',user.id],enabled:writable,
    queryFn:()=>workspace<{id:string;name:string;is_default:boolean}[]>('team-roles'),
  });
  const save = useMutation({
    mutationFn:async(form:FormData)=>{
      if (member.id) await accountRequest('role',{role_id:role,user_id:member.id});
      else await accountRequest(invite?'invite':'users',{...Object.fromEntries(form),role_id:role});
    },
    onSuccess:()=>{
      toast({title:member.id?'Role updated':invite?'Invitation sent':'Team member added'});
      setMember(null);
      cache.invalidateQueries({queryKey:['list']});
    },
  });
  function open(row?:RecordRow) {
    save.reset();setInvite(false);setRole(String(row?.role_id || roles.find(r=>r.is_default)?.id || 'role-staff'));setMember(row || {id:''});
  }
  return <>
    <Directory resource="team" description="People, responsibilities and workspace access."
      columns={[['name','Member'],['email','Email'],['job_title','Position'],['department','Department'],['role','Role','badge'],['status','Status','badge']]}
      filters={{role:{},status:{active:'Active',inactive:'Inactive'}}}
      rowActions={row=>writable && row.id!==user.id && (isOwner || row.role_id!=='role-owner') && <Button variant="outline" size="sm" onClick={()=>open(row)}>Change role</Button>}>
      {isOwner && <Button variant="outline" asChild><Link to="/roles"><Shield />Permissions</Link></Button>}
      {writable && <Button onClick={()=>open()}><UserPlus />Add member</Button>}
    </Directory>
    {member && <Dialog open onOpenChange={v=>!v && setMember(null)}>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>{member.id?`Change role · ${member.name}`:'Add team member'}</DialogTitle>
        <form className="space-y-4" onSubmit={e=>{e.preventDefault();save.mutate(new FormData(e.currentTarget));}}>
          {!member.id && <>
            <Field name="email" type="email" label="Work email" autoComplete="username" required />
            <label className="flex items-center justify-between gap-2">Send an email invitation<Switch checked={invite} onCheckedChange={setInvite} /></label>
            {!invite && <>
              <Field name="full_name" label="Full name" required />
              <Field name="password" type="password" label="Initial password" minLength={8} required autoComplete="new-password" />
            </>}
          </>}
          <Picker label="Role" required value={role} options={roles} onChange={setRole} />
          {save.error && <p className="text-destructive" role="alert">{save.error.message}</p>}
          <Button className="w-full" disabled={save.isPending || !roles.some(r=>r.id===role)}>{member.id?'Save role':invite?'Send invitation':'Create member'}</Button>
        </form>
      </DialogContent>
    </Dialog>}
  </>;
}
