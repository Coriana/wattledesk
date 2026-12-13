import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Shield, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import Directory from '@/components/shared/Directory';
import { Field, Picker } from '@/components/shared/Editor';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { usePermissions } from '@/contexts/PermissionContext';
import { accountRequest } from '@/lib/account';
import { workspace } from '@/lib/records';
import type { RecordRow } from '@/components/data-table/RecordTable';

interface Invitation {
  user: { email: string };
  invite_token: string;
  invite_url?: string;
  emailed: boolean;
}

export default function Team() {
  const { user } = useAuth();
  const { canWrite, isOwner } = usePermissions();
  const { toast } = useToast();
  const cache = useQueryClient();
  const [member, setMember] = useState<RecordRow>();
  const [invite, setInvite] = useState(false);
  const [role, setRole] = useState('');
  const [invitation, setInvitation] = useState<Invitation>();
  const [copied, setCopied] = useState(false);
  const inviteLink = useRef<HTMLInputElement>(null);
  const link = invitation?.invite_url || (invitation && `${window.location.origin}/signup?token=${invitation.invite_token}`);
  const writable = canWrite('team');
  const { data: roles = [] } = useQuery({
    queryKey: ['team-roles', user?.id],
    enabled: writable,
    queryFn: () => workspace<{ id: string; name: string; is_default: boolean }[]>('team-roles'),
  });
  const save = useMutation({
    mutationFn: async (form: FormData) => {
      if (member.id) {
        await accountRequest('role', { role_id: role, user_id: member.id });
        return;
      }
      const details = { ...Object.fromEntries(form), role_id: role };
      if (invite) return accountRequest<Invitation>('invite', details);
      await accountRequest('users', details);
    },
    onSuccess: (createdInvite) => {
      if (createdInvite) {
        setInvitation(createdInvite);
        toast({ title: createdInvite.emailed ? 'Invitation sent' : 'Invitation ready to share' });
      } else {
        toast({ title: member.id ? 'Role updated' : 'Team member added' });
        setMember(undefined);
      }
      void cache.invalidateQueries({ queryKey: ['list'] });
      void cache.invalidateQueries({ queryKey: ['search'] });
    },
  });
  function open(row?: RecordRow, withLink = false) {
    save.reset();
    setInvite(withLink);
    setInvitation(undefined);
    setCopied(false);
    setRole(String(row?.role_id || roles.find(r => r.is_default)?.id || 'role-staff'));
    setMember(row || { id: '' });
  }

  async function handleCopy() {
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(link);
      } else {
        inviteLink.current?.select();
        if (!document.execCommand('copy')) throw new Error('Clipboard unavailable');
      }
      setCopied(true);
    } catch {
      inviteLink.current?.select();
      toast({ title: 'Copy the selected link to share it' });
    }
  }
  return <>
    <Directory resource="team" description="People, responsibilities and workspace access."
      columns={[['name','Member'],['email','Email'],['job_title','Position'],['department','Department'],['role','Role','badge'],['status','Status','badge']]}
      filters={{role:{},status:{active:'Active',inactive:'Inactive'}}}
      empty={writable ? <>
        Invite a colleague to join your workspace.
        <div className="mt-3"><Button variant="outline" size="sm" onClick={() => open(undefined, true)}><UserPlus />Invite a teammate</Button></div>
      </> : 'Ask an owner or team administrator to invite a colleague.'}
      rowActions={row=>writable && row.id!==user?.id && (isOwner || row.role_id!=='role-owner') && <Button variant="outline" size="sm" onClick={()=>open(row)}>Change role</Button>}>
      {isOwner && <Button variant="outline" asChild><Link to="/roles"><Shield />Permissions</Link></Button>}
      {writable && <Button onClick={()=>open()}><UserPlus />Add member</Button>}
    </Directory>
    {member && <Dialog open onOpenChange={open => {
      if (!open && !save.isPending) setMember(undefined);
    }}>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>{invitation ? 'Invitation link' : member.id ? `Change role · ${member.name}` : 'Add team member'}</DialogTitle>
        {invitation ? (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {invitation.emailed
                ? `The invitation was emailed to ${invitation.user.email}.`
                : `Email wasn’t sent. Copy the invitation link and share it with ${invitation.user.email}.`}
            </p>
            <div className="flex items-center gap-2">
              <Input aria-label="Invitation link" ref={inviteLink} readOnly value={link} onFocus={event => event.currentTarget.select()} />
              <Button variant="outline" onClick={handleCopy}>
                {copied ? <Check /> : <Copy />}
                {copied ? 'Copied' : 'Copy'}
              </Button>
            </div>
            <Button className="w-full" onClick={() => setMember(undefined)}>Done</Button>
          </div>
        ) : (
          <form className="space-y-4" onSubmit={event => {
            event.preventDefault();
            if (!save.isPending && roles.some(option => option.id === role)) save.mutate(new FormData(event.currentTarget));
          }}>
            {!member.id && <>
              <Field name="email" type="email" label="Work email" autoComplete="username" required />
              <label className="flex items-center justify-between gap-2">
                Invite with a link
                <Switch checked={invite} onCheckedChange={setInvite} disabled={save.isPending} />
              </label>
              {invite ? (
                <p className="text-sm text-muted-foreground">Copy the link to share it directly. It expires in 72 hours and is also emailed when SMTP is configured.</p>
              ) : (
                <>
                  <Field name="full_name" label="Full name" required />
                  <Field name="password" type="password" label="Initial password" minLength={8} required autoComplete="new-password" />
                </>
              )}
            </>}
            <Picker label="Role" required value={role} options={roles} onChange={setRole} disabled={save.isPending} />
            {save.error && <p className="text-destructive" role="alert">{save.error.message}</p>}
            <Button className="w-full" disabled={save.isPending || !roles.some(option => option.id === role)}>
              {member.id ? 'Save role' : invite ? 'Create invitation' : 'Create member'}
            </Button>
          </form>
        )}
      </DialogContent>
    </Dialog>}
  </>;
}
