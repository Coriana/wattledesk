import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { Textarea } from '@/components/ui/textarea';
import LocationSelector from '@/components/LocationSelector';
import { Field, SaveBar } from '@/components/shared/Editor';
import { PageHeader } from '@/components/shared/Workspace';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { usePermissions } from '@/contexts/PermissionContext';
import { supabase } from '@/integrations/supabase/client';
import { unwrap } from '@/lib/records';
import type { Tables } from '@/integrations/supabase/types';

export default function NewVendor() {
  const [draft,setDraft] = useState<Partial<Tables<'vendors'>>>({});
  const { canRead } = usePermissions();
  const { user } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const save = useMutation({
    mutationFn:async()=>unwrap(await supabase.from('vendors').insert({...draft,name:draft.name.trim(),user_id:user.id}).select().single()),
    onSuccess:row=>{navigate(`/vendors/${row.id}`,{replace:true});toast({title:'Vendor added'});},
    onError:err=>toast({title:'Could not save vendor',description:err.message,variant:'destructive'}),
  });
  return <form className="max-w-3xl space-y-5" onSubmit={e=>{e.preventDefault();save.mutate();}}>
    <PageHeader title="New vendor" />
    <div className="panel grid gap-4 p-5 sm:grid-cols-2">
      <Field label="Vendor name" id="name" required pattern=".*\S.*" onChange={e=>setDraft({...draft,name:e.target.value})} />
      <Field label="Contact" onChange={e=>setDraft({...draft,contact_name:e.target.value})} />
      <Field label="Email" type="email" onChange={e=>setDraft({...draft,contact_email:e.target.value})} />
      <Field label="Phone" type="tel" onChange={e=>setDraft({...draft,contact_phone:e.target.value})} />
      <Field label="Address" onChange={e=>setDraft({...draft,address:e.target.value})} />
      {canRead('locations') && <LocationSelector value={draft.location_id} onChange={location_id=>setDraft({...draft,location_id})} />}
      <label className="sm:col-span-2">Notes<Textarea className="mt-2" onChange={e=>setDraft({...draft,notes:e.target.value})} /></label>
    </div>
    <SaveBar dirty={!!Object.keys(draft).length} pending={save.isPending} cancel={()=>navigate('/vendors')} label="Save vendor" />
  </form>;
}
