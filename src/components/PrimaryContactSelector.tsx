import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { usePermissions } from '@/contexts/PermissionContext';
import { supabase } from '@/integrations/supabase/client';
import { unwrap } from '@/lib/records';
import type { Tables } from '@/integrations/supabase/types';

type EntityType = 'client' | 'vendor';
type Affiliation = Tables<'contact_affiliations'> & { contacts: Tables<'contacts'> | null };
type ContactFields = Pick<Tables<'clients'>, 'contact_name' | 'contact_email' | 'contact_phone'>;

export function useOrganizationAffiliations(entityType: EntityType, entityId: string) {
  const { user } = useAuth();
  const { canRead } = usePermissions();

  return useQuery({
    queryKey: ['affiliated-contacts', user?.id, entityType, entityId],
    enabled: Boolean(user && entityId && canRead('clients')),
    queryFn: async (): Promise<Affiliation[]> => unwrap(await supabase
      .from('contact_affiliations')
      .select('*, contacts(*)')
      .eq(entityType === 'client' ? 'client_id' : 'vendor_id', entityId)
      .order('start_date', { ascending: false })),
  });
}

export function useRefreshContacts() {
  const queryClient = useQueryClient();
  return () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ['affiliated-contacts'] }),
    queryClient.invalidateQueries({ queryKey: ['contacts'] }),
    queryClient.invalidateQueries({ queryKey: ['contacts-searchable'] }),
    queryClient.invalidateQueries({
      predicate: ({ queryKey }) => queryKey[0] === 'list' && ['clients', 'vendors', 'invoices'].includes(
        (queryKey[2] as { resource?: string } | undefined)?.resource,
      ),
    }),
  ]);
}

export async function setPrimaryAffiliation(entityType: EntityType, entityId: string, affiliationId?: string) {
  const entityColumn = entityType === 'client' ? 'client_id' : 'vendor_id';
  if (affiliationId) {
    // The database demotes the old primary atomically with this update.
    const updated = unwrap(await supabase.from('contact_affiliations')
      .update({ is_primary: true }).in('id', [affiliationId]).eq(entityColumn, entityId).is('end_date', null));
    if (!updated.length) throw new Error('This affiliation is no longer current.');
    return;
  }

  unwrap(await supabase.from('contact_affiliations').update({ is_primary: false })
    .eq(entityColumn, entityId).eq('is_primary', true).is('end_date', null));
}

export default function PrimaryContactSelector({ entityType, entityId, fields }: {
  entityType: EntityType;
  entityId: string;
  fields: Partial<ContactFields>;
}) {
  const { toast } = useToast();
  const { canWrite } = usePermissions();
  const { data, isLoading, isError } = useOrganizationAffiliations(entityType, entityId);
  const refreshContacts = useRefreshContacts();
  const writable = canWrite('clients') && canWrite(entityType === 'client' ? 'clients' : 'vendors');
  const current = data?.filter(affiliation => !affiliation.end_date) ?? [];
  const primary = current.find(affiliation => affiliation.is_primary);
  const update = useMutation({
    mutationFn: (value: string) => setPrimaryAffiliation(entityType, entityId, value === 'none' ? undefined : value),
    onError: error => toast({ title: 'Could not update primary contact', description: error.message, variant: 'destructive' }),
    onSettled: refreshContacts,
  });

  const contact = primary?.contacts;
  const name = data ? contact?.name : fields.contact_name;
  const email = data ? contact?.email : fields.contact_email;
  const phone = data ? contact?.phone : fields.contact_phone;

  return <div className="space-y-2">
    <h2 className="section-title">Primary contact</h2>
    {isLoading ? <p className="text-sm text-muted-foreground">Loading contact…</p> : <>
      {contact ? <Link className="quiet-link block font-medium" to={`/contacts/${contact.id}`}>{name}</Link>
        : <p>{name || 'No primary contact'}</p>}
      {email && <a className="quiet-link block break-all text-sm" href={`mailto:${email}`}>{email}</a>}
      {phone && <a className="quiet-link block text-sm" href={`tel:${phone}`}>{phone}</a>}
    </>}
    {isError && <p className="text-sm text-muted-foreground">Could not load affiliations.</p>}
    {writable && data && (current.length ? (
      <Select value={primary?.id ?? 'none'} onValueChange={value => update.mutate(value)} disabled={update.isPending}>
        <SelectTrigger aria-label="Primary contact"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="none">None</SelectItem>
          {current.map(affiliation => <SelectItem key={affiliation.id} value={affiliation.id}>
            {affiliation.contacts?.name ?? 'Unknown contact'}{affiliation.title && ` · ${affiliation.title}`}
          </SelectItem>)}
        </SelectContent>
      </Select>
    ) : <p className="text-sm text-muted-foreground">Add or link someone from the Contacts tab.</p>)}
  </div>;
}
