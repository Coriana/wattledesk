import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Plus, Search, Star, UserMinus, User } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useConfirm } from '@/components/ConfirmDialog';
import { setPrimaryAffiliation, useOrganizationAffiliations, useRefreshContacts } from '@/components/PrimaryContactSelector';
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/Workspace';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { usePermissions } from '@/contexts/PermissionContext';
import { supabase } from '@/integrations/supabase/client';
import type { Tables } from '@/integrations/supabase/types';
import { formatDisplayDate, todayLocal } from '@/lib/dates';
import { cn } from '@/lib/utils';

type Contact = Tables<'contacts'>;
type ContactAffiliation = Tables<'contact_affiliations'> & { contacts: Contact | null };

type AffiliatedContactsProps =
  | { entityType: 'client'; entityId: string }
  | { entityType: 'vendor'; entityId: string };

const emptyNewPerson = { name: '', title: '', email: '', phone: '' };

/**
 * Generalized "who's affiliated with this client/vendor" panel, built on the
 * person-centric `contacts` + `contact_affiliations` model. Replaces the old
 * per-client `ClientContacts` component.
 */
export default function AffiliatedContacts({ entityType, entityId }: AffiliatedContactsProps) {
  const { toast } = useToast();
  const confirm = useConfirm();
  const { user } = useAuth();
  const { canWrite } = usePermissions();
  const writable = canWrite('clients') && canWrite(entityType === 'client' ? 'clients' : 'vendors');
  const entityColumn = entityType === 'client' ? 'client_id' : 'vendor_id';
  const refreshContacts = useRefreshContacts();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [mode, setMode] = useState<'new' | 'link'>('new');
  const [saving, setSaving] = useState(false);

  const [newPerson, setNewPerson] = useState(emptyNewPerson);
  const [createdPersonId, setCreatedPersonId] = useState<string>();
  const [newPersonPrimary, setNewPersonPrimary] = useState(false);
  const [newPersonStartDate, setNewPersonStartDate] = useState(todayLocal());
  const [newPersonEndDate, setNewPersonEndDate] = useState('');

  const [linkSearch, setLinkSearch] = useState('');
  const [linkSelectedId, setLinkSelectedId] = useState<string | null>(null);
  const [linkTitle, setLinkTitle] = useState('');
  const [linkPrimary, setLinkPrimary] = useState(false);
  const [linkStartDate, setLinkStartDate] = useState(todayLocal());
  const [linkEndDate, setLinkEndDate] = useState('');

  const { data: affiliations = [], isLoading, isError, refetch } = useOrganizationAffiliations(entityType, entityId);

  const currentAffiliations = affiliations.filter(a => !a.end_date);
  const currentContactIds = new Set(currentAffiliations.map(a => a.contact_id));

  const { data: searchableContacts = [] } = useQuery({
    queryKey: ['contacts-searchable', user?.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('contacts')
        .select('*')
        .eq('is_active', true)
        .order('name');
      if (error) throw new Error(error.message);
      return (data || []) as Contact[];
    },
    enabled: dialogOpen && mode === 'link',
  });

  const linkCandidates = searchableContacts.filter(c => {
    if (!linkEndDate && currentContactIds.has(c.id)) return false;
    const q = linkSearch.trim().toLowerCase();
    if (!q) return true;
    return c.name.toLowerCase().includes(q) || (c.email ?? '').toLowerCase().includes(q);
  });

  const sortedCurrent = currentAffiliations.sort((a, b) => {
    if (!!a.is_primary !== !!b.is_primary) {
      return a.is_primary ? -1 : 1;
    }
    return (a.contacts?.name ?? '').localeCompare(b.contacts?.name ?? '');
  });
  const sortedAffiliations = [...sortedCurrent, ...affiliations.filter(a => a.end_date)];

  function resetDialog() {
    setMode('new');
    setNewPerson(emptyNewPerson);
    setCreatedPersonId(undefined);
    setNewPersonPrimary(false);
    setNewPersonStartDate(todayLocal());
    setNewPersonEndDate('');
    setLinkSearch('');
    setLinkSelectedId(null);
    setLinkTitle('');
    setLinkPrimary(false);
    setLinkStartDate(todayLocal());
    setLinkEndDate('');
  }

  async function handleCreateNewPerson() {
    if (!newPerson.name.trim()) {
      toast({ title: 'Error', description: 'Name is required', variant: 'destructive' });
      return;
    }

    if (newPersonEndDate && newPersonEndDate < (newPersonStartDate || todayLocal())) {
      toast({ title: 'Error', description: 'End date cannot be before start date', variant: 'destructive' });
      return;
    }

    setSaving(true);
    let contactId = createdPersonId;
    if (!contactId) {
      const { data: contact, error } = await supabase
        .from('contacts')
        .insert({
          name: newPerson.name.trim(),
          email: newPerson.email.trim() || null,
          phone: newPerson.phone.trim() || null,
        })
        .select()
        .single();
      if (error || !contact) {
        toast({ title: 'Could not create contact', description: error?.message, variant: 'destructive' });
        setSaving(false);
        return;
      }
      contactId = contact.id;
      setCreatedPersonId(contactId);
    }

    const { error } = await supabase.from('contact_affiliations').insert({
      contact_id: contactId,
      [entityColumn]: entityId,
      title: newPerson.title.trim() || null,
      is_primary: newPersonPrimary,
      start_date: newPersonStartDate || todayLocal(),
      end_date: newPersonEndDate || null,
    }).select().single();

    if (error) {
      toast({ title: 'Person created, affiliation could not be saved', description: error.message, variant: 'destructive' });
      setSaving(false);
      void refreshContacts();
      return;
    }

    await completeAffiliation('Contact added');
  }

  async function handleLinkExisting() {
    if (!linkSelectedId) {
      toast({ title: 'Error', description: 'Select a person to link', variant: 'destructive' });
      return;
    }

    if (linkEndDate && linkEndDate < (linkStartDate || todayLocal())) {
      toast({ title: 'Error', description: 'End date cannot be before start date', variant: 'destructive' });
      return;
    }

    setSaving(true);

    const { error } = await supabase.from('contact_affiliations').insert({
      contact_id: linkSelectedId,
      [entityColumn]: entityId,
      title: linkTitle.trim() || null,
      is_primary: linkPrimary,
      start_date: linkStartDate || todayLocal(),
      end_date: linkEndDate || null,
    }).select().single();

    if (error) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' });
      setSaving(false);
      return;
    }

    await completeAffiliation('Contact linked');
  }

  async function completeAffiliation(title: string) {
    setDialogOpen(false);
    resetDialog();
    toast({ title });
    await refreshContacts();
    setSaving(false);
  }

  async function handleSetPrimary(affiliation: Tables<'contact_affiliations'>) {
    setSaving(true);
    try {
      await setPrimaryAffiliation(entityType, entityId, affiliation.id);
    } catch (error) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' });
    } finally {
      await refreshContacts();
      setSaving(false);
    }
  }

  async function handleEndAffiliation(affiliation: ContactAffiliation) {
    const personName = affiliation.contacts?.name ?? 'This person';
    if (!(await confirm({
      title: 'End this affiliation?',
      description: `${personName} stays in Contacts with their full history — they'll just no longer show as current here.`,
      confirmLabel: 'End Affiliation',
    }))) return;

    setSaving(true);
    const today = todayLocal();
    const { error } = await supabase
      .from('contact_affiliations')
      .update({ end_date: affiliation.start_date > today ? affiliation.start_date : today })
      .eq('id', affiliation.id);

    if (error) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' });
    } else {
      toast({ title: 'Success', description: 'Affiliation ended' });
      await refreshContacts();
    }
    setSaving(false);
  }

  if (isLoading) return <LoadingState />;
  if (isError) return <ErrorState message="Could not load affiliated contacts" retry={refetch} />;

  return (
    <section className="panel">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
        <h2 className="section-title">Contacts · {currentAffiliations.length} current</h2>
        {writable && <Dialog
          open={dialogOpen}
          onOpenChange={(open) => {
            if (saving) return;
            setDialogOpen(open);
            if (!open) resetDialog();
          }}
        >
          <DialogTrigger asChild>
            <Button size="sm" disabled={saving}>
              <Plus className="h-4 w-4 mr-2" />
              Add Contact
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Add Contact</DialogTitle>
            </DialogHeader>
            <Tabs value={mode} onValueChange={(v) => setMode(v as 'new' | 'link')}>
              <TabsList className="grid grid-cols-2">
                <TabsTrigger value="new">New Person</TabsTrigger>
                <TabsTrigger value="link">Link Existing</TabsTrigger>
              </TabsList>

              <TabsContent value="new" className="space-y-3 mt-4">
                <div className="space-y-2">
                  <Label>Name *</Label>
                  <Input
                    value={newPerson.name} disabled={!!createdPersonId}
                    onChange={(e) => setNewPerson({ ...newPerson, name: e.target.value })}
                    placeholder="Full name"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Title</Label>
                  <Input
                    value={newPerson.title}
                    onChange={(e) => setNewPerson({ ...newPerson, title: e.target.value })}
                    placeholder="Job title"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label>Email</Label>
                    <Input
                      type="email"
                      value={newPerson.email} disabled={!!createdPersonId}
                      onChange={(e) => setNewPerson({ ...newPerson, email: e.target.value })}
                      placeholder="email@example.com"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Phone</Label>
                    <Input
                      value={newPerson.phone} disabled={!!createdPersonId}
                      onChange={(e) => setNewPerson({ ...newPerson, phone: e.target.value })}
                      placeholder="Phone number"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label>Start date</Label>
                    <Input
                      type="date"
                      value={newPersonStartDate}
                      onChange={(e) => setNewPersonStartDate(e.target.value)}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>End date</Label>
                    <Input
                      type="date"
                      value={newPersonEndDate}
                      onChange={(e) => setNewPersonEndDate(e.target.value)}
                    />
                  </div>
                </div>
                <div className="flex items-center space-x-2">
                  <Checkbox
                    id="new-person-primary"
                    checked={newPersonPrimary}
                    onCheckedChange={(checked) => setNewPersonPrimary(!!checked)}
                  />
                  <Label htmlFor="new-person-primary">Set as primary contact</Label>
                </div>
                <Button className="w-full" onClick={handleCreateNewPerson} disabled={saving}>
                  {saving ? 'Adding...' : 'Add Contact'}
                </Button>
              </TabsContent>

              <TabsContent value="link" className="space-y-3 mt-4">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    className="pl-9"
                    placeholder="Search by name or email..."
                    value={linkSearch}
                    onChange={(e) => setLinkSearch(e.target.value)}
                  />
                </div>
                <ScrollArea className="h-48 border rounded-md">
                  <div className="p-1">
                    {linkCandidates.length === 0 ? (
                      <p className="text-sm text-muted-foreground text-center py-4">
                        No matching people found
                      </p>
                    ) : (
                      linkCandidates.map(c => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => setLinkSelectedId(c.id)}
                          className={cn(
                            'w-full text-left px-3 py-2 rounded-md text-sm transition-colors',
                            linkSelectedId === c.id
                              ? 'bg-primary text-primary-foreground'
                              : 'hover:bg-muted'
                          )}
                        >
                          <div className="font-medium">{c.name}</div>
                          {c.email && <div className="text-xs text-muted-foreground">{c.email}</div>}
                        </button>
                      ))
                    )}
                  </div>
                </ScrollArea>
                <div className="space-y-2">
                  <Label>Title</Label>
                  <Input
                    value={linkTitle}
                    onChange={(e) => setLinkTitle(e.target.value)}
                    placeholder="Job title at this entity"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label>Start date</Label>
                    <Input
                      type="date"
                      value={linkStartDate}
                      onChange={(e) => setLinkStartDate(e.target.value)}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>End date</Label>
                    <Input
                      type="date"
                      value={linkEndDate}
                      onChange={(e) => setLinkEndDate(e.target.value)}
                    />
                  </div>
                </div>
                <div className="flex items-center space-x-2">
                  <Checkbox
                    id="link-primary"
                    checked={linkPrimary}
                    onCheckedChange={(checked) => setLinkPrimary(!!checked)}
                  />
                  <Label htmlFor="link-primary">Set as primary contact</Label>
                </div>
                <Button className="w-full" onClick={handleLinkExisting} disabled={saving || !linkCandidates.some(contact => contact.id === linkSelectedId)}>
                  {saving ? 'Linking...' : 'Link Contact'}
                </Button>
              </TabsContent>
            </Tabs>
          </DialogContent>
        </Dialog>}
      </div>
      <div className="p-4">
        {sortedAffiliations.length === 0 ? (
          <EmptyState title="No contacts yet" icon={User} />
        ) : (
          <div className="space-y-2">
            {sortedAffiliations.map(affiliation => {
              const contact = affiliation.contacts;
              return (
                <div key={affiliation.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link to={`/contacts/${affiliation.contact_id}`} className="quiet-link font-medium">
                        {contact?.name ?? 'Unknown'}
                      </Link>
                      {affiliation.title && (
                        <span className="text-muted-foreground">· {affiliation.title}</span>
                      )}
                      {!!affiliation.is_primary && (
                        <Badge variant="secondary" className="gap-1">
                          <Star className="h-3 w-3" />
                          Primary
                        </Badge>
                      )}
                      {affiliation.end_date && <Badge variant="outline">Past</Badge>}
                    </div>
                    <div className="flex flex-wrap gap-x-4 text-sm">
                      {contact?.email && <a className="quiet-link break-all" href={`mailto:${contact.email}`}>{contact.email}</a>}
                      {contact?.phone && <a className="quiet-link" href={`tel:${contact.phone}`}>{contact.phone}</a>}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {formatDisplayDate(affiliation.start_date)} → {affiliation.end_date ? formatDisplayDate(affiliation.end_date) : 'Current'}
                    </p>
                  </div>
                  {writable && !affiliation.end_date && <div className="flex items-center gap-1">
                    {!affiliation.is_primary && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleSetPrimary(affiliation)}
                        aria-label="Set as primary contact"
                        disabled={saving}
                      >
                        <Star className="h-4 w-4" />
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => handleEndAffiliation(affiliation)}
                      aria-label="End affiliation"
                      disabled={saving}
                    >
                      <UserMinus className="h-4 w-4" />
                    </Button>
                  </div>}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
