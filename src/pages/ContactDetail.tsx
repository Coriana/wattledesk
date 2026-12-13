import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Save, Plus, Check, ChevronsUpDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Checkbox } from '@/components/ui/checkbox';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { useConfirm } from '@/components/ConfirmDialog';
import { setPrimaryAffiliation, useRefreshContacts } from '@/components/PrimaryContactSelector';
import { ErrorState, LoadingState, PageHeader, StatusBadge } from '@/components/shared/Workspace';
import { useToast } from '@/hooks/use-toast';
import { useWorkspace } from '@/hooks/useWorkspace';
import { usePermissions } from '@/contexts/PermissionContext';
import { supabase } from '@/integrations/supabase/client';
import { formatDisplayDate, todayLocal } from '@/lib/dates';
import { cn } from '@/lib/utils';
import type { Tables } from '@/integrations/supabase/types';

type Affiliation = Tables<'contact_affiliations'>;

type AffiliationWithOrg = Affiliation & {
  clients: { name: string } | null;
  vendors: { name: string } | null;
};

interface OrgOption {
  id: string;
  name: string;
}

const emptyContact = {
  name: '',
  email: '',
  phone: '',
  notes: '',
  is_active: true,
};

export default function ContactDetail() {
  const { id } = useParams();
  return <ContactRecord key={id} id={id} />;
}

function ContactRecord({ id }: { id: string }) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const confirm = useConfirm();
  const { canRead, canWrite } = usePermissions();
  const writable = canWrite('clients');
  const vendorWritable = writable && canWrite('vendors');
  const refreshContacts = useRefreshContacts();
  const isNew = id === 'new';

  const [loading, setLoading] = useState(!isNew);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [contact, setContact] = useState(emptyContact);
  const { back } = useWorkspace(isNew ? undefined : contact.name);

  const [affiliations, setAffiliations] = useState<AffiliationWithOrg[]>([]);
  const [affiliationsLoading, setAffiliationsLoading] = useState(false);
  const [affiliationsError, setAffiliationsError] = useState(false);
  const [updatingAffiliation, setUpdatingAffiliation] = useState(false);

  // Add Affiliation dialog state
  const [dialogOpen, setDialogOpen] = useState(false);
  const [orgType, setOrgType] = useState<'client' | 'vendor'>('client');
  const [clients, setClients] = useState<OrgOption[]>([]);
  const [vendors, setVendors] = useState<OrgOption[]>([]);
  const [orgId, setOrgId] = useState('');
  const [orgPickerOpen, setOrgPickerOpen] = useState(false);
  const [affTitle, setAffTitle] = useState('');
  const [affStartDate, setAffStartDate] = useState(todayLocal());
  const [affEndDate, setAffEndDate] = useState('');
  const [affIsPrimary, setAffIsPrimary] = useState(false);
  const [addingAffiliation, setAddingAffiliation] = useState(false);

  // Edit Affiliation dialog state
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [editingAffiliation, setEditingAffiliation] = useState<AffiliationWithOrg | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editStartDate, setEditStartDate] = useState('');
  const [editEndDate, setEditEndDate] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  useEffect(() => {
    if (!isNew && id) {
      fetchContact();
      fetchAffiliations();
    }
  }, [id, isNew]);

  useEffect(() => {
    if (dialogOpen) {
      fetchOrgs();
    }
  }, [dialogOpen]);

  async function fetchContact() {
    setLoading(true);
    setLoadError(false);
    const { data, error } = await supabase
      .from('contacts')
      .select('*')
      .eq('id', id)
      .single();

    if (error || !data) {
      setLoadError(true);
      setLoading(false);
      return;
    }

    setContact({
      name: data.name,
      email: data.email || '',
      phone: data.phone || '',
      notes: data.notes || '',
      is_active: data.is_active ?? true,
    });
    setLoading(false);
  }

  async function fetchAffiliations() {
    setAffiliationsLoading(true);
    setAffiliationsError(false);
    const { data, error } = await supabase
      .from('contact_affiliations')
      .select('*, clients(name), vendors(name)')
      .eq('contact_id', id);

    if (error) {
      setAffiliationsError(true);
      setAffiliationsLoading(false);
      return;
    }

    // Current (no end date) first, newest start_date first within each group.
    const sorted = [...((data || []) as AffiliationWithOrg[])].sort((a, b) => {
      const aCurrent = a.end_date == null;
      const bCurrent = b.end_date == null;
      if (aCurrent !== bCurrent) return aCurrent ? -1 : 1;
      return (b.start_date || '').localeCompare(a.start_date || '');
    });

    setAffiliations(sorted);
    setAffiliationsLoading(false);
  }

  async function fetchOrgs() {
    const [clientsRes, vendorsRes] = await Promise.all([
      supabase.from('clients').select('id, name').eq('is_active', true).order('name'),
      vendorWritable ? supabase.from('vendors').select('id, name').eq('is_active', true).order('name') : null,
    ]);
    setClients(clientsRes.data || []);
    setVendors(vendorsRes?.data || []);
  }

  async function handleSave() {
    if (!contact.name.trim()) {
      toast({ title: 'Error', description: 'Name is required', variant: 'destructive' });
      return;
    }

    setSaving(true);

    const payload = {
      name: contact.name.trim(),
      email: contact.email || null,
      phone: contact.phone || null,
      notes: contact.notes || null,
      is_active: contact.is_active,
    };

    if (isNew) {
      const { data, error } = await supabase
        .from('contacts')
        .insert(payload)
        .select()
        .single();

      if (error) {
        toast({ title: 'Error', description: error.message, variant: 'destructive' });
      } else {
        toast({ title: 'Success', description: 'Contact created' });
        await refreshContacts();
        navigate(`/contacts/${data.id}`, { replace: true, state: { from: back } });
      }
    } else {
      const { error } = await supabase.from('contacts').update(payload).eq('id', id);

      if (error) {
        toast({ title: 'Error', description: error.message, variant: 'destructive' });
      } else {
        toast({ title: 'Success', description: 'Contact saved' });
        await refreshContacts();
      }
    }
    setSaving(false);
  }

  function openAddAffiliationDialog() {
    setOrgType('client');
    setOrgId('');
    setAffTitle('');
    setAffStartDate(todayLocal());
    setAffEndDate('');
    setAffIsPrimary(false);
    setDialogOpen(true);
  }

  async function handleAddAffiliation() {
    if (!orgId) {
      toast({ title: 'Error', description: `Select a ${orgType}`, variant: 'destructive' });
      return;
    }

    if (affEndDate && affEndDate < (affStartDate || todayLocal())) {
      toast({ title: 'Error', description: 'End date cannot be before start date', variant: 'destructive' });
      return;
    }

    setAddingAffiliation(true);

    const { error } = await supabase.from('contact_affiliations').insert({
      contact_id: id,
      client_id: orgType === 'client' ? orgId : null,
      vendor_id: orgType === 'vendor' ? orgId : null,
      title: affTitle || null,
      start_date: affStartDate || todayLocal(),
      end_date: affEndDate || null,
      is_primary: affIsPrimary,
    }).select().single();

    if (error) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' });
    } else {
      toast({ title: 'Success', description: 'Affiliation added' });
      setDialogOpen(false);
      await Promise.all([fetchAffiliations(), refreshContacts()]);
    }
    setAddingAffiliation(false);
  }

  function openEditAffiliationDialog(affiliation: AffiliationWithOrg) {
    setEditingAffiliation(affiliation);
    setEditTitle(affiliation.title || '');
    setEditStartDate(affiliation.start_date || todayLocal());
    setEditEndDate(affiliation.end_date || '');
    setEditDialogOpen(true);
  }

  async function handleUpdateAffiliation() {
    if (!editingAffiliation) return;

    if (!editStartDate) {
      toast({ title: 'Error', description: 'Start date is required', variant: 'destructive' });
      return;
    }

    if (editEndDate && editEndDate < editStartDate) {
      toast({ title: 'Error', description: 'End date cannot be before start date', variant: 'destructive' });
      return;
    }
    if (!editEndDate && editingAffiliation.end_date && affiliations.some(affiliation =>
      affiliation.id !== editingAffiliation.id && !affiliation.end_date &&
      affiliation.client_id === editingAffiliation.client_id && affiliation.vendor_id === editingAffiliation.vendor_id,
    )) {
      toast({ title: 'This organisation already has a current affiliation', variant: 'destructive' });
      return;
    }

    setSavingEdit(true);

    const { error } = await supabase
      .from('contact_affiliations')
      .update({
        title: editTitle || null,
        start_date: editStartDate,
        end_date: editEndDate || null,
        ...(!editEndDate && editingAffiliation.end_date ? { is_primary: false } : {}),
      })
      .eq('id', editingAffiliation.id);

    setSavingEdit(false);
    if (error) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' });
    } else {
      toast({ title: 'Success', description: 'Affiliation updated' });
      setEditDialogOpen(false);
      await Promise.all([fetchAffiliations(), refreshContacts()]);
    }
  }

  async function handleEndAffiliation(affiliation: AffiliationWithOrg) {
    const orgName = affiliation.clients?.name || affiliation.vendors?.name || 'this organisation';
    if (!(await confirm({
      title: 'End this affiliation?',
      description: `End ${contact.name || 'this contact'}'s affiliation with ${orgName}?`,
      confirmLabel: 'End Affiliation',
    }))) return;

    setUpdatingAffiliation(true);
    const today = todayLocal();
    const { error } = await supabase
      .from('contact_affiliations')
      .update({ end_date: affiliation.start_date > today ? affiliation.start_date : today })
      .eq('id', affiliation.id);

    if (error) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' });
    } else {
      toast({ title: 'Success', description: 'Affiliation ended' });
      await Promise.all([fetchAffiliations(), refreshContacts()]);
    }
    setUpdatingAffiliation(false);
  }

  async function handleSetPrimary(affiliation: AffiliationWithOrg) {
    const orgId = affiliation.client_id ?? affiliation.vendor_id;
    if (!orgId) return;

    setUpdatingAffiliation(true);
    try {
      await setPrimaryAffiliation(affiliation.client_id ? 'client' : 'vendor', orgId, affiliation.id);
      toast({ title: 'Success', description: 'Primary contact updated' });
    } catch (error) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' });
    }
    await Promise.all([fetchAffiliations(), refreshContacts()]);
    setUpdatingAffiliation(false);
  }

  if (loading) return <LoadingState />;
  if (loadError) return <ErrorState message="Could not open contact" retry={fetchContact} />;
  if (isNew && !writable) return <p className="text-muted-foreground">You do not have permission to create contacts.</p>;

  const currentOrgIds = new Set(affiliations.filter(a => !a.end_date).map(a => a.client_id ?? a.vendor_id));
  const orgOptions = (orgType === 'client' ? clients : vendors).filter(org => affEndDate || !currentOrgIds.has(org.id));
  const selectedOrg = orgOptions.find((o) => o.id === orgId);

  return (
    <div className="space-y-5">
      <Link to={back} className="quiet-link inline-flex items-center gap-1 text-xs">
        <ArrowLeft className="size-4" />Contacts
      </Link>
      <PageHeader title={isNew ? 'New contact' : contact.name}
        description={!isNew && <StatusBadge value={contact.is_active ? 'active' : 'inactive'} />}>
        {writable && <Button type="submit" form="contact-details" disabled={saving}>
          <Save className="h-4 w-4 mr-2" />
          {saving ? 'Saving...' : 'Save'}
        </Button>}
      </PageHeader>

      <form id="contact-details" className="panel space-y-4 p-5" onSubmit={e => { e.preventDefault(); if (writable && !saving) handleSave(); }}>
        <h2 className="section-title">Details</h2>
        <fieldset className="space-y-4" disabled={!writable || saving}>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="contact-name">Name *</Label>
              <Input
                id="contact-name"
                required
                value={contact.name}
                onChange={(e) => setContact({ ...contact, name: e.target.value })}
                placeholder="Full name"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="contact-email">Email</Label>
              <Input
                id="contact-email"
                type="email"
                value={contact.email}
                onChange={(e) => setContact({ ...contact, email: e.target.value })}
                placeholder="email@example.com"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="contact-phone">Phone</Label>
              <Input
                id="contact-phone"
                type="tel"
                value={contact.phone}
                onChange={(e) => setContact({ ...contact, phone: e.target.value })}
                placeholder="Phone number"
              />
            </div>
            <div className="flex items-center justify-between">
              <Label htmlFor="contact-active">Active</Label>
              <Switch
                id="contact-active"
                checked={contact.is_active}
                onCheckedChange={(checked) => setContact({ ...contact, is_active: checked })}
              />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="contact-notes">Notes</Label>
            <Textarea
              id="contact-notes"
              value={contact.notes}
              onChange={(e) => setContact({ ...contact, notes: e.target.value })}
              placeholder="Additional notes about this contact..."
              rows={4}
            />
          </div>
        </fieldset>
      </form>

      {!isNew && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>Affiliations</CardTitle>
            {writable && <Button size="sm" disabled={affiliationsLoading || updatingAffiliation} onClick={openAddAffiliationDialog}>
              <Plus className="h-4 w-4 mr-2" />
              Add Affiliation
            </Button>}
          </CardHeader>
          <CardContent>
            {affiliationsLoading ? (
              <p className="text-muted-foreground text-center py-4">Loading...</p>
            ) : affiliationsError ? (
              <ErrorState message="Could not load affiliations" retry={fetchAffiliations} />
            ) : affiliations.length === 0 ? (
              <p className="text-muted-foreground text-center py-4">No affiliations yet</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Organisation</TableHead>
                    <TableHead>Title</TableHead>
                    <TableHead>Dates</TableHead>
                    <TableHead></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {affiliations.map((affiliation) => {
                    const isCurrent = affiliation.end_date == null;
                    const orgResource = affiliation.client_id ? 'clients' : 'vendors';
                    const canEditAffiliation = writable && canWrite(orgResource);
                    const org = affiliation.client_id
                       ? { name: affiliation.clients?.name || 'Unknown client', href: `/clients/${affiliation.client_id}?tab=contacts` }
                       : { name: affiliation.vendors?.name || 'Unknown vendor', href: `/vendors/${affiliation.vendor_id}?tab=contacts` };

                    return (
                      <TableRow key={affiliation.id} className={cn(!isCurrent && 'text-muted-foreground')}>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            {canRead(orgResource) ? <Link to={org.href} className="quiet-link font-medium">
                              {org.name}
                            </Link> : <span>{org.name}</span>}
                            {!!affiliation.is_primary && (
                              <Badge variant="secondary">Primary</Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>{affiliation.title || '-'}</TableCell>
                        <TableCell>
                          {formatDisplayDate(affiliation.start_date)} → {isCurrent ? 'Current' : formatDisplayDate(affiliation.end_date)}
                        </TableCell>
                        <TableCell className="text-right">
                            {canEditAffiliation && <div className="flex justify-end gap-2">
                             <Button variant="ghost" size="sm" disabled={updatingAffiliation} onClick={() => openEditAffiliationDialog(affiliation)}>
                              Edit
                            </Button>
                            {isCurrent && (
                              <>
                                {!affiliation.is_primary && (
                                   <Button variant="ghost" size="sm" disabled={updatingAffiliation} onClick={() => handleSetPrimary(affiliation)}>
                                    Set Primary
                                  </Button>
                                )}
                                 <Button variant="ghost" size="sm" disabled={updatingAffiliation} onClick={() => handleEndAffiliation(affiliation)}>
                                  End Affiliation
                                </Button>
                              </>
                            )}
                           </div>}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Affiliation</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Organisation type</Label>
              <ToggleGroup
                type="single"
                value={orgType}
                onValueChange={(v) => {
                  if (!v) return;
                  setOrgType(v as 'client' | 'vendor');
                  setOrgId('');
                  setAffIsPrimary(false);
                }}
                className="justify-start"
              >
                <ToggleGroupItem value="client" className="px-4">Client</ToggleGroupItem>
                {vendorWritable && <ToggleGroupItem value="vendor" className="px-4">Vendor</ToggleGroupItem>}
              </ToggleGroup>
            </div>

            <div className="space-y-2">
              <Label>{orgType === 'client' ? 'Client' : 'Vendor'} *</Label>
              <Popover open={orgPickerOpen} onOpenChange={setOrgPickerOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    role="combobox"
                    aria-expanded={orgPickerOpen}
                    className="w-full justify-between font-normal"
                  >
                    {selectedOrg ? selectedOrg.name : `Select ${orgType}...`}
                    <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[--radix-popover-trigger-width] p-0">
                  <Command>
                    <CommandInput placeholder={`Search ${orgType}s...`} />
                    <CommandList>
                      <CommandEmpty>No {orgType} found.</CommandEmpty>
                      <CommandGroup>
                        {orgOptions.map((org) => (
                          <CommandItem
                            key={org.id}
                            value={org.name}
                            onSelect={() => {
                              setOrgId(org.id);
                              setOrgPickerOpen(false);
                            }}
                          >
                            <Check className={cn('mr-2 h-4 w-4', orgId === org.id ? 'opacity-100' : 'opacity-0')} />
                            {org.name}
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            </div>

            <div className="space-y-2">
              <Label>Title</Label>
              <Input
                value={affTitle}
                onChange={(e) => setAffTitle(e.target.value)}
                placeholder="e.g. Operations Manager"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Start date</Label>
                <Input
                  type="date"
                  value={affStartDate}
                  onChange={(e) => setAffStartDate(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label>End date</Label>
                <Input
                  type="date"
                  value={affEndDate}
                  onChange={(e) => setAffEndDate(e.target.value)}
                />
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Checkbox
                id="affIsPrimary"
                checked={affIsPrimary}
                onCheckedChange={(checked) => setAffIsPrimary(checked === true)}
              />
              <Label htmlFor="affIsPrimary" className="font-normal cursor-pointer">
                Primary contact
              </Label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
             <Button onClick={handleAddAffiliation} disabled={addingAffiliation || !selectedOrg}>
              {addingAffiliation ? 'Adding...' : 'Add Affiliation'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={editDialogOpen} onOpenChange={setEditDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit Affiliation</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Title</Label>
              <Input
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                placeholder="e.g. Operations Manager"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Start date</Label>
                <Input
                  type="date"
                  value={editStartDate}
                  onChange={(e) => setEditStartDate(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label>End date</Label>
                <Input
                  type="date"
                  value={editEndDate}
                  onChange={(e) => setEditEndDate(e.target.value)}
                />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              Clear the end date to make this affiliation current again.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditDialogOpen(false)}>Cancel</Button>
            <Button onClick={handleUpdateAffiliation} disabled={savingEdit}>
              {savingEdit ? 'Saving...' : 'Save'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
