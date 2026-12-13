import { useQuery } from '@tanstack/react-query';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { Plus, Search, User } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ListPagination } from '@/components/ListPagination';
import { EmptyState, ErrorState, LoadingState, PageHeader, StatusBadge } from '@/components/shared/Workspace';
import { usePagination } from '@/hooks/usePagination';
import { useAuth } from '@/contexts/AuthContext';
import { usePermissions } from '@/contexts/PermissionContext';
import { supabase } from '@/integrations/supabase/client';
import { unwrap } from '@/lib/records';
import type { Tables } from '@/integrations/supabase/types';

type AffiliationWithOrg = Tables<'contact_affiliations'> & {
  clients: { name: string } | null;
  vendors: { name: string } | null;
};
type ContactWithAffiliations = Tables<'contacts'> & {
  contact_affiliations: AffiliationWithOrg[] | null;
};

function currentAffiliations(contact: ContactWithAffiliations) {
  return (contact.contact_affiliations ?? []).filter(affiliation => !affiliation.end_date);
}

export default function Contacts() {
  const { user } = useAuth();
  const { canWrite } = usePermissions();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const search = params.get('q') ?? '';
  const query = search.trim().toLowerCase();
  const from = { from: location.pathname + location.search };
  const { data: contacts = [], isLoading, isError, refetch } = useQuery({
    queryKey: ['contacts', user?.id],
    queryFn: async (): Promise<ContactWithAffiliations[]> => unwrap(await supabase
      .from('contacts')
      .select('*, contact_affiliations(*, clients(name), vendors(name))')
      .order('name')),
  });

  const filteredContacts = contacts.filter(contact => {
    const organizations = currentAffiliations(contact).flatMap(affiliation => [
      affiliation.clients?.name, affiliation.vendors?.name, affiliation.title,
    ]);
    return [contact.name, contact.email, contact.phone, ...organizations]
      .some(value => value?.toLowerCase().includes(query));
  });
  const pagination = usePagination(filteredContacts);

  function updateSearch(value: string) {
    setParams(value ? { q: value } : {}, { replace: true });
    pagination.setPage(1);
  }

  return <div className="space-y-5">
    <PageHeader title="Contacts" description="People across your clients and vendors.">
      {canWrite('clients') && <Button asChild><Link to="/contacts/new" state={from}><Plus />New contact</Link></Button>}
    </PageHeader>
    <div className="relative max-w-sm">
      <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input aria-label="Search contacts" placeholder="Search contacts…" className="pl-9"
        value={search} onChange={e => updateSearch(e.target.value)} />
    </div>
    <section className="panel">
      {isLoading ? <LoadingState />
        : isError ? <ErrorState message="Could not load contacts" retry={refetch} />
        : !contacts.length ? <EmptyState title="No contacts yet" icon={User}>
          Link people to the clients and vendors they work with.
          {canWrite('clients') && <div className="mt-3"><Button variant="outline" size="sm" asChild>
            <Link to="/contacts/new" state={from}>New contact</Link>
          </Button></div>}
        </EmptyState>
        : !filteredContacts.length ? <EmptyState title="No matching contacts">
          <Button variant="outline" size="sm" onClick={() => updateSearch('')}>Clear search</Button>
        </EmptyState> : <>
          <div className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Organisation</TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead>Phone</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pagination.pageItems.map(contact => <TableRow key={contact.id}>
                  <TableCell><Link className="quiet-link font-medium" to={`/contacts/${contact.id}`} state={from}>{contact.name}</Link></TableCell>
                  <TableCell><OrganizationLinks contact={contact} /></TableCell>
                  <TableCell>{contact.email ? <a className="quiet-link break-all" href={`mailto:${contact.email}`}>{contact.email}</a> : '—'}</TableCell>
                  <TableCell>{contact.phone ? <a className="quiet-link" href={`tel:${contact.phone}`}>{contact.phone}</a> : '—'}</TableCell>
                  <TableCell><StatusBadge value={contact.is_active === false ? 'inactive' : 'active'} /></TableCell>
                </TableRow>)}
              </TableBody>
            </Table>
          </div>
          <div className="divide-y md:hidden">
            {pagination.pageItems.map(contact => <div className="space-y-1 p-4" key={contact.id}>
              <div className="flex items-center justify-between gap-2">
                <Link className="quiet-link font-medium" to={`/contacts/${contact.id}`} state={from}>{contact.name}</Link>
                <StatusBadge value={contact.is_active === false ? 'inactive' : 'active'} />
              </div>
              <div className="text-sm"><OrganizationLinks contact={contact} /></div>
              {contact.email && <a className="quiet-link block break-all text-sm" href={`mailto:${contact.email}`}>{contact.email}</a>}
              {contact.phone && <a className="quiet-link block text-sm" href={`tel:${contact.phone}`}>{contact.phone}</a>}
            </div>)}
          </div>
          <ListPagination page={pagination.page} totalPages={pagination.totalPages} total={pagination.total}
            startIndex={pagination.startIndex} endIndex={pagination.endIndex} onPageChange={pagination.setPage} />
        </>}
    </section>
  </div>;
}

function OrganizationLinks({ contact }: { contact: ContactWithAffiliations }) {
  const { canRead } = usePermissions();
  const affiliations = currentAffiliations(contact);
  if (!affiliations.length) return <span className="text-muted-foreground">—</span>;

  return <ul className="space-y-1">
    {affiliations.map(affiliation => {
      const resource = affiliation.client_id ? 'clients' : 'vendors';
      const organization = affiliation.clients ?? affiliation.vendors;
      const id = affiliation.client_id ?? affiliation.vendor_id;
      const name = organization?.name ?? 'Unknown organisation';

      return <li key={affiliation.id}>
        {canRead(resource) && organization ? <Link className="quiet-link" to={`/${resource}/${id}?tab=contacts`}>{name}</Link> : name}
        {affiliation.title && <span className="text-muted-foreground"> · {affiliation.title}</span>}
      </li>;
    })}
  </ul>;
}
