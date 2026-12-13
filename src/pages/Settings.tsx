import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { usePermissions } from '@/contexts/PermissionContext';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useConfirm } from '@/components/ConfirmDialog';
import { useToast } from '@/hooks/use-toast';
import { Save, Plus, Trash2, Star, Percent, Palette } from 'lucide-react';
import TradingNameCard from '@/components/TradingNameCard';
import LogoUploader from '@/components/settings/LogoUploader';
import { useBranding } from '@/contexts/BrandingContext';
import { customAppName, DEFAULT_APP_NAME } from '@/lib/branding';

interface TradingName {
  id: string;
  name: string;
  is_default: boolean;
  is_active: boolean;
  abn?: string;
  bank_name?: string;
  bank_bsb?: string;
  bank_account_number?: string;
  bank_account_name?: string;
  paypal_email?: string;
  other_payment_details?: string;
}

interface TaxRate {
  id: string;
  name: string;
  rate: number;
  is_default: boolean;
  is_active: boolean;
}

const CURRENCIES = [
  { code: 'AUD', name: 'Australian Dollar', locale: 'en-AU' },
  { code: 'USD', name: 'US Dollar', locale: 'en-US' },
  { code: 'GBP', name: 'British Pound', locale: 'en-GB' },
  { code: 'EUR', name: 'Euro', locale: 'de-DE' },
  { code: 'NZD', name: 'New Zealand Dollar', locale: 'en-NZ' },
  { code: 'CAD', name: 'Canadian Dollar', locale: 'en-CA' },
  { code: 'CUSTOM', name: 'Custom...', locale: '' },
];

interface Role {
  id: string;
  name: string;
}

export default function Settings() {
  const [params,setParams] = useSearchParams();
  const {canWrite} = usePermissions();
  const writable = canWrite('settings');
  const { toast } = useToast();
  const confirm = useConfirm();
  const { refetch: refetchBranding } = useBranding();
  const [saving, setSaving] = useState(false);
  const original = useRef<Record<string, unknown>>({});
  const [settings, setSettings] = useState<any>({ 
    name: '', 
    trading_name: '', 
    abn: '', 
    address: '', 
    email: '', 
    phone: '', 
    invoice_prefix: 'INV-',
    invoice_next_number: 1, 
    default_payment_terms: 30, 
    default_tax_rate: 10,
    default_hourly_rate: 0,
    default_tax_rate_id: null,
    default_billable_time: true,
    default_billable_expenses: false,
    app_name: '',
    logo_url: null,
    favicon_url: null,
    currency: 'AUD',
    currency_locale: 'en-AU',
    default_role_id: null,
  });
  const [tradingNames, setTradingNames] = useState<TradingName[]>([]);
  const [newTradingName, setNewTradingName] = useState('');
  const [taxRates, setTaxRates] = useState<TaxRate[]>([]);
  const [newTaxRate, setNewTaxRate] = useState({ name: '', rate: '' });
  const [roles, setRoles] = useState<Role[]>([]);

  useEffect(() => {
    fetchSettings();
    fetchTradingNames();
    fetchTaxRates();
    fetchRoles();
  }, []);

  async function fetchRoles() {
    const { data } = await supabase.from('roles').select('id, name').order('name');
    setRoles((data || []).filter(role=>role.id!=='role-owner'));
  }

  async function fetchSettings() {
    const { data } = await supabase.from('company_settings').select('*').limit(1).maybeSingle();
    if (data) {
      original.current = { ...data, app_name: customAppName(data.app_name) };
      setSettings(original.current);
    }
  }

  async function fetchTradingNames() {
    const { data } = await supabase.from('trading_names').select('*').order('is_default', { ascending: false }).order('name');
    setTradingNames(data || []);
  }

  async function fetchTaxRates() {
    const { data } = await supabase.from('tax_rates').select('*').order('is_default', { ascending: false }).order('name');
    setTaxRates(data || []);
  }

  async function handleSave() {
    if (!settings.name?.trim() || !/[^\s-]/.test(settings.invoice_prefix || '') || !Number.isSafeInteger(settings.invoice_next_number)
        || settings.invoice_next_number < 1 || settings.invoice_next_number >= Number.MAX_SAFE_INTEGER
        || !Number.isInteger(settings.default_payment_terms) || !/^[A-Z]{3}$/.test(settings.currency)) {
      toast({title:'Check the company name, currency, invoice numbering and payment terms.',variant:'destructive'});
      return;
    }
    // Saving unrelated settings must not rewind another user's job/invoice counter.
    const changes = Object.fromEntries(Object.entries(settings).filter(([key, value]) => original.current[key] !== value));
    if (!Object.keys(changes).length) return;
    setSaving(true);
    const { error } = await supabase.from('company_settings').update(changes).eq('id',settings.id);
    if (error) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' });
    } else {
      original.current = settings;
      toast({ title: 'Success', description: 'Settings saved' });
      refetchBranding();
      fetchTaxRates();
    }
    setSaving(false);
  }

  async function handleAddTradingName() {
    if (!newTradingName.trim()) {
      toast({ title: 'Error', description: 'Trading name is required', variant: 'destructive' });
      return;
    }

    const isFirst = tradingNames.length === 0;
    const { data: userData } = await supabase.auth.getUser();
    const { error } = await supabase.from('trading_names').insert({
      name: newTradingName.trim(),
      is_default: isFirst,
      is_active: true,
      user_id: userData.user?.id,
    });

    if (error) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' });
    } else {
      toast({ title: 'Success', description: 'Trading name added' });
      setNewTradingName('');
      fetchTradingNames();
    }
  }

  async function handleSetDefault(id: string) {
    const { error } = await supabase.from('trading_names').update({ is_default: true, is_active:true }).eq('id', id);
    
    if (error) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' });
    } else {
      toast({ title: 'Success', description: 'Default trading name updated' });
      fetchTradingNames();
    }
  }

  async function handleDeleteTradingName(id: string) {
    const tn = tradingNames.find(t => t.id === id);
    if (tn?.is_default) {
      toast({ title: 'Error', description: 'Cannot delete the default trading name', variant: 'destructive' });
      return;
    }

    if (!(await confirm({
      title: 'Delete this trading name?',
      confirmLabel: 'Delete',
      destructive: true,
    }))) return;

    const { error } = await supabase.from('trading_names').delete().eq('id', id);
    if (error) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' });
    } else {
      toast({ title: 'Success', description: 'Trading name deleted' });
      fetchTradingNames();
    }
  }

  // Tax Rates handlers
  async function handleAddTaxRate() {
    if (!newTaxRate.name.trim() || newTaxRate.rate === '' || Number(newTaxRate.rate)<0 || Number(newTaxRate.rate)>100) {
      toast({ title: 'Error', description: 'Enter a name and a rate between 0 and 100%.', variant: 'destructive' });
      return;
    }

    const isFirst = taxRates.length === 0;
    const { data: userData } = await supabase.auth.getUser();
    const { data, error } = await supabase.from('tax_rates').insert({
      name: newTaxRate.name.trim(),
      rate: parseFloat(newTaxRate.rate),
      is_default: isFirst,
      is_active: true,
      user_id: userData.user?.id,
    }).select().single();

    if (error) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' });
    } else {
      toast({ title: 'Success', description: 'Tax rate added' });
      setNewTaxRate({ name: '', rate: '' });
      fetchTaxRates();
      // If first tax rate, set as company default
      if (isFirst && data) {
        await handleSetDefaultTaxRate(data.id,data.rate);
      }
    }
  }

  async function handleSetDefaultTaxRate(id: string, rate: number) {
    const { error } = await supabase.from('company_settings').update({default_tax_rate_id:id}).eq('id',settings.id);
    
    if (error) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' });
    } else {
      toast({ title: 'Success', description: 'Default tax rate updated' });
      setSettings(prev=>({ ...prev, default_tax_rate_id:id, default_tax_rate:rate }));
      fetchTaxRates();
    }
  }

  async function handleDeleteTaxRate(id: string) {
    const tr = taxRates.find(t => t.id === id);
    if (tr?.is_default) {
      toast({ title: 'Error', description: 'Cannot delete the default tax rate', variant: 'destructive' });
      return;
    }

    if (!(await confirm({
      title: 'Delete this tax rate?',
      confirmLabel: 'Delete',
      destructive: true,
    }))) return;

    const { error } = await supabase.from('tax_rates').delete().eq('id', id);
    if (error) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' });
    } else {
      toast({ title: 'Success', description: 'Tax rate deleted' });
      fetchTaxRates();
    }
  }

  async function handleToggleTaxRateActive(id: string, isActive: boolean) {
    const { error } = await supabase.from('tax_rates').update({ is_active: !isActive }).eq('id', id);
    if (error) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' });
    } else {
      fetchTaxRates();
    }
  }

  return (
    <div className="space-y-6">
      <div className="sticky top-14 z-10 flex items-center justify-between border-b bg-canvas py-3 sm:top-16">
        <div>
          <h1 className="text-3xl font-bold">Settings</h1>
          <p className="text-muted-foreground">Configure your business</p>
        </div>
        {writable ? <Button onClick={handleSave} disabled={saving || !settings.id}>
          <Save className="h-4 w-4 mr-2" />
          {saving ? 'Saving...' : 'Save'}
        </Button> : <span className="text-muted-foreground">Read only</span>}
      </div>

      <Tabs value={params.get('tab') || 'company'} onValueChange={tab=>setParams({tab},{replace:true})}>
        <TabsList className="h-auto max-w-full flex-wrap justify-start">
          <TabsTrigger value="company">Company</TabsTrigger>
          <TabsTrigger value="branding">Branding</TabsTrigger>
          <TabsTrigger value="trading-names">Trading Names</TabsTrigger>
          <TabsTrigger value="tax-rates">Tax Rates</TabsTrigger>
          <TabsTrigger value="invoicing">Invoicing</TabsTrigger>
        </TabsList>

        <fieldset disabled={!writable} className="min-w-0">
        <TabsContent value="company">
          <Card>
            <CardHeader><CardTitle>Company Information</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="company-name">Company Name</Label>
                  <Input id="company-name" value={settings.name} onChange={(e) => setSettings({ ...settings, name: e.target.value })} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="trading-name">Primary Trading Name</Label>
                  <Input id="trading-name"
                    value={settings.trading_name || ''} 
                    onChange={(e) => setSettings({ ...settings, trading_name: e.target.value })} 
                    placeholder="See Trading Names tab for multiple"
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="abn">ABN</Label>
                <Input id="abn" value={settings.abn || ''} onChange={(e) => setSettings({ ...settings, abn: e.target.value })} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="address">Address</Label>
                <Input id="address" value={settings.address || ''} onChange={(e) => setSettings({ ...settings, address: e.target.value })} />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="email">Email</Label>
                  <Input id="email" type="email" value={settings.email || ''} onChange={(e) => setSettings({ ...settings, email: e.target.value })} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="phone">Phone</Label>
                  <Input id="phone" type="tel" value={settings.phone || ''} onChange={(e) => setSettings({ ...settings, phone: e.target.value })} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Currency</Label>
                  <Select
                    value={CURRENCIES.slice(0, -1).find(c => c.code === settings.currency) ? settings.currency : 'CUSTOM'}
                    onValueChange={(value) => {
                      if (value === 'CUSTOM') {
                        // Keep current values if switching to custom, or set defaults
                        if (CURRENCIES.slice(0, -1).find(c => c.code === settings.currency)) {
                          setSettings({ 
                            ...settings, 
                            currency: '',
                            currency_locale: ''
                          });
                        }
                      } else {
                        const selected = CURRENCIES.find(c => c.code === value);
                        setSettings({ 
                          ...settings, 
                          currency: value,
                          currency_locale: selected?.locale || 'en-AU'
                        });
                      }
                    }}
                  >
                    <SelectTrigger aria-label="Currency">
                      <SelectValue placeholder="Select currency" />
                    </SelectTrigger>
                    <SelectContent>
                      {CURRENCIES.map((currency) => (
                        <SelectItem key={currency.code} value={currency.code}>
                          {currency.code === 'CUSTOM' ? currency.name : `${currency.code} - ${currency.name}`}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {/* Custom currency inputs */}
                  {!CURRENCIES.slice(0, -1).find(c => c.code === settings.currency) && (
                    <div className="grid grid-cols-2 gap-2 mt-2">
                      <div>
                        <Label className="text-xs">Currency Code</Label>
                        <Input 
                          value={settings.currency || ''}
                          onChange={(e) => setSettings({...settings, currency: e.target.value.toUpperCase()})}
                          placeholder="e.g., JPY"
                          maxLength={3}
                        />
                      </div>
                      <div>
                        <Label className="text-xs">Locale</Label>
                        <Input 
                          value={settings.currency_locale || ''}
                          onChange={(e) => setSettings({...settings, currency_locale: e.target.value})}
                          placeholder="e.g., ja-JP"
                        />
                      </div>
                    </div>
                  )}
                </div>
                <div className="space-y-2">
                  <Label>Default Role for New Users</Label>
                  <Select
                    value={settings.default_role_id || ''}
                    onValueChange={(value) => setSettings({ ...settings, default_role_id: value || null })}
                  >
                    <SelectTrigger aria-label="Default role for new users">
                      <SelectValue placeholder="Select default role" />
                    </SelectTrigger>
                    <SelectContent>
                      {roles.map((role) => (
                        <SelectItem key={role.id} value={role.id}>
                          {role.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">New users will be assigned this role</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="branding">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Palette className="h-5 w-5" />
                Branding
              </CardTitle>
              <p className="text-sm text-muted-foreground">
                Customize how your app looks with your company's branding.
              </p>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="space-y-2">
                <Label>App Name</Label>
                <Input 
                  value={settings.app_name || ''} 
                  onChange={(e) => setSettings({ ...settings, app_name: e.target.value })}
                  aria-label="App name" placeholder={DEFAULT_APP_NAME}
                />
                <p className="text-sm text-muted-foreground">
                  Displayed in the sidebar header and browser tab
                </p>
              </div>

              <div className="border-t pt-6">
                <LogoUploader
                  label="Company Logo"
                  description="Displayed in the sidebar. Recommended: 200x50px, PNG or SVG"
                  currentUrl={settings.logo_url}
                  onUpload={(url) => setSettings({ ...settings, logo_url: url })}
                  folder="branding/logo"
                  previewSize="lg"
                />
              </div>

              <div className="border-t pt-6">
                <LogoUploader
                  label="Favicon"
                  description="Shown in browser tabs. Recommended: 32x32px PNG or ICO"
                  currentUrl={settings.favicon_url}
                  onUpload={(url) => setSettings({ ...settings, favicon_url: url })}
                  folder="branding/favicon"
                  previewSize="sm"
                  accept="image/png,image/x-icon,image/ico"
                />
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="trading-names">
          <Card>
            <CardHeader>
              <CardTitle>Trading Names</CardTitle>
              <p className="text-sm text-muted-foreground">Manage multiple trading names for your business. Select which trading name to use when creating jobs.</p>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex gap-2">
                <Input 
                  placeholder="Add new trading name..." 
                  value={newTradingName} 
                  onChange={(e) => setNewTradingName(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleAddTradingName()}
                />
                <Button onClick={handleAddTradingName}>
                  <Plus className="h-4 w-4 mr-2" />
                  Add
                </Button>
              </div>

              <div className="space-y-4">
                {tradingNames.length === 0 ? (
                  <p className="text-sm text-muted-foreground py-4 text-center">No trading names added yet</p>
                ) : (
                  tradingNames.map((tn) => (
                    <TradingNameCard 
                      key={tn.id} 
                      tradingName={tn} 
                      onSetDefault={handleSetDefault}
                      onDelete={handleDeleteTradingName}
                      onUpdate={fetchTradingNames}
                    />
                  ))
                )}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="tax-rates">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Percent className="h-5 w-5" />
                Tax Rates
              </CardTitle>
              <p className="text-sm text-muted-foreground">Define tax types with custom names and rates. The default tax rate will be used for new invoice lines.</p>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex gap-2">
                <Input 
                  placeholder="Tax name (e.g. GST, VAT)..." 
                  value={newTaxRate.name} 
                  onChange={(e) => setNewTaxRate({ ...newTaxRate, name: e.target.value })}
                  className="flex-1"
                />
                <Input 
                  type="number"
                  step="0.01"
                  placeholder="Rate %"
                  value={newTaxRate.rate} 
                  onChange={(e) => setNewTaxRate({ ...newTaxRate, rate: e.target.value })}
                  className="w-24"
                />
                <Button onClick={handleAddTaxRate}>
                  <Plus className="h-4 w-4 mr-2" />
                  Add
                </Button>
              </div>

              <div className="space-y-2">
                {taxRates.length === 0 ? (
                  <p className="text-sm text-muted-foreground py-4 text-center">No tax rates added yet. Add at least one tax rate to use on invoices.</p>
                ) : (
                  taxRates.map((tr) => (
                    <div key={tr.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
                      <div className="flex items-center gap-3">
                        <Switch aria-label={`Enable ${tr.name}`}
                          checked={!!tr.is_active} disabled={!!tr.is_default}
                          onCheckedChange={() => handleToggleTaxRateActive(tr.id, tr.is_active)}
                        />
                        <div>
                          <span className={`font-medium ${!tr.is_active ? 'text-muted-foreground line-through' : ''}`}>
                            {tr.name}
                          </span>
                          <span className={`ml-2 text-sm ${!tr.is_active ? 'text-muted-foreground' : 'text-muted-foreground'}`}>
                            ({tr.rate}%)
                          </span>
                        </div>
                        {!!tr.is_default && (
                          <Badge variant="secondary" className="gap-1">
                            <Star className="h-3 w-3" />
                            Default
                          </Badge>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        {!tr.is_default && (
                          <Button variant="ghost" size="sm" disabled={!tr.is_active} onClick={() => handleSetDefaultTaxRate(tr.id,tr.rate)}>
                            Set as Default
                          </Button>
                        )}
                        {!tr.is_default && (
                          <Button aria-label={`Delete ${tr.name}`} variant="ghost" size="sm" onClick={() => handleDeleteTaxRate(tr.id)}>
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </Button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="invoicing">
          <Card>
            <CardHeader><CardTitle>Invoice Settings</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="prefix">Invoice Prefix</Label>
                  <Input id="prefix" value={settings.invoice_prefix} onChange={(e) => setSettings({ ...settings, invoice_prefix: e.target.value })} />
                  <p className="text-xs text-muted-foreground">Include the separator, e.g. INV-</p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="next-number">Next Invoice Number</Label>
                  <Input id="next-number" type="number" min="1" value={settings.invoice_next_number} onChange={(e) => setSettings({ ...settings, invoice_next_number: Math.max(1,Number(e.target.value)) })} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="payment-terms">Default Payment Terms (days)</Label>
                  <Input id="payment-terms" type="number" min="0" value={settings.default_payment_terms} onChange={(e) => setSettings({ ...settings, default_payment_terms: Math.max(0,Number(e.target.value)) })} />
                </div>
                <div className="space-y-2">
                  <Label>Default Tax Rate</Label>
                  <Select
                    value={settings.default_tax_rate_id || ''}
                    onValueChange={(value) => setSettings({ ...settings, default_tax_rate_id: value || null,default_tax_rate:taxRates.find(t=>t.id===value)?.rate ?? settings.default_tax_rate })}
                  >
                    <SelectTrigger aria-label="Default tax rate">
                      <SelectValue placeholder="Select default tax rate" />
                    </SelectTrigger>
                    <SelectContent>
                      {taxRates.filter(tr => tr.is_active).map((tr) => (
                        <SelectItem key={tr.id} value={tr.id}>
                          {tr.name} ({tr.rate}%)
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="hourly-rate">Default Hourly Rate ({settings.currency})</Label>
                <p className="text-sm text-muted-foreground">Applied to new jobs automatically</p>
                <Input id="hourly-rate"
                  type="number"
                  step="0.01"
                  value={settings.default_hourly_rate || ''} 
                  onChange={(e) => setSettings({ ...settings, default_hourly_rate: parseFloat(e.target.value) || 0 })} 
                  placeholder="0.00"
                />
              </div>
              <div className="flex items-center gap-3 pt-2">
                <Switch
                  id="default_billing_in_advance"
                  checked={!!settings.default_billing_in_advance}
                  onCheckedChange={(checked) => setSettings({ ...settings, default_billing_in_advance: checked })}
                />
                <div>
                  <Label htmlFor="default_billing_in_advance">Bill asset rentals in advance</Label>
                  <p className="text-sm text-muted-foreground">When enabled, invoices show the upcoming billing period (e.g., Feb invoice for Feb rent). When disabled, invoices show the previous period (arrears).</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        </fieldset>
      </Tabs>
    </div>
  );
}
