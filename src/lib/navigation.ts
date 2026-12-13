import {
  Activity, BookOpen, BriefcaseBusiness, ChartNoAxesCombined, CircleAlert, CircleHelp, Contact,
  FileText, KeyRound, Landmark, MapPin, Monitor, Package, Settings2, ShieldCheck,
  Store, SunMedium, Users, UsersRound, WalletCards,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export interface Destination {
  name: string;
  href: string;
  icon: LucideIcon;
  group: string;
  resource?: string;
  create?: string;
}

export const destinations: Destination[] = [
  { name: 'Today', href: '/', icon: SunMedium, group: '' },
  { name: 'Jobs', href: '/jobs', resource: 'jobs', icon: BriefcaseBusiness, group: 'Work', create: 'New job' },
  { name: 'Clients', href: '/clients', resource: 'clients', icon: Users, group: 'Work', create: 'New client' },
  { name: 'Contacts', href: '/contacts', resource: 'clients', icon: Contact, group: 'Work', create: 'New contact' },
  { name: 'Issues', href: '/issues', resource: 'issues', icon: CircleAlert, group: 'Work', create: 'Log issue' },
  { name: 'Invoices', href: '/invoices', resource: 'invoices', icon: FileText, group: 'Finance', create: 'New invoice' },
  { name: 'Payments', href: '/payments', resource: 'payments', icon: WalletCards, group: 'Finance' },
  { name: 'Banking', href: '/banking', resource: 'banking', icon: Landmark, group: 'Finance' },
  { name: 'Reports', href: '/reports', resource: 'reports', icon: ChartNoAxesCombined, group: 'Finance' },
  { name: 'Inventory', href: '/inventory', resource: 'inventory', icon: Package, group: 'Resources', create: 'New item' },
  { name: 'Assets', href: '/assets', resource: 'assets', icon: Monitor, group: 'Resources', create: 'New asset' },
  { name: 'Vendors', href: '/vendors', resource: 'vendors', icon: Store, group: 'Resources', create: 'New vendor' },
  { name: 'Locations', href: '/locations', resource: 'locations', icon: MapPin, group: 'Resources', create: 'New location' },
  { name: 'Knowledge base', href: '/knowledge-base', resource: 'kb', icon: BookOpen, group: 'Resources', create: 'New article' },
  { name: 'Team', href: '/team', resource: 'team', icon: UsersRound, group: 'Administration' },
  { name: 'Roles', href: '/roles', resource: 'settings', icon: ShieldCheck, group: 'Administration' },
  { name: 'API keys', href: '/api-keys', resource: 'settings', icon: KeyRound, group: 'Administration' },
  { name: 'Activity log', href: '/activity-log', resource: 'settings', icon: Activity, group: 'Administration' },
  { name: 'Settings', href: '/settings', resource: 'settings', icon: Settings2, group: 'Administration' },
  { name: 'Help & docs', href: '/docs', icon: CircleHelp, group: 'Support' },
];

export function destinationFor(path: string) {
  return destinations.find(item => item.href === path || path.startsWith(`${item.href}/`));
}
