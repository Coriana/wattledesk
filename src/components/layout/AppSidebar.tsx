import { Link, NavLink } from 'react-router-dom';
import { ChevronDown, PanelLeftClose, PanelLeftOpen, Star } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePreference } from '@/hooks/usePreference';
import { useBranding } from '@/contexts/BrandingContext';
import { cn } from '@/lib/utils';
import type { Destination } from '@/lib/navigation';

interface Props {
  items: Destination[];
  current?: Destination;
  collapsed?: boolean;
  onToggle?: () => void;
  onNavigate?: () => void;
}

export default function AppSidebar({ items, current, collapsed, onToggle, onNavigate }: Props) {
  const { branding } = useBranding();
  const [closed, setClosed] = usePreference('sections', ['Administration']);
  const [folded, setFolded] = usePreference<string>('folded', '');
  const [pins, setPins] = usePreference<string[]>('pins', []);
  const toggle = (values: string[], name: string) => values.includes(name) ? values.filter(x => x !== name) : [...values, name];
  const groups = [...new Set(items.map(i => i.group))];
  const pinned = items.filter(i => pins.includes(i.href));
  if (pinned.length && !collapsed) groups.splice(1, 0, 'Favourites');

  function row(item: Destination, favourite = false) {
    const pinned = pins.includes(item.href);
    return <div key={item.href} className="group relative">
      <NavLink to={item.href} end={item.href === '/'} title={item.name} aria-label={item.name} onClick={onNavigate}
        className={({ isActive }) => cn('flex min-h-9 items-center gap-3 rounded-lg px-3 text-[13px] font-medium text-sidebar-foreground hover:bg-muted hover:text-foreground',
          collapsed && 'justify-center px-0', isActive && 'bg-sidebar-accent text-sidebar-accent-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground')}>
        <item.icon className="size-[17px] shrink-0" strokeWidth={1.8} />
        {!collapsed && item.name}
      </NavLink>
      {!collapsed && item.resource && <button aria-label={`${pinned ? 'Unpin' : 'Pin'} ${item.name}`} onClick={() => setPins(toggle(pins, item.href))}
        className={cn('absolute right-1 top-1 rounded p-1.5 text-muted-foreground hover:text-primary focus-visible:opacity-100', !favourite && 'opacity-0 group-hover:opacity-100')}>
        <Star className={cn('size-3.5', pinned && 'fill-current')} />
      </button>}
    </div>;
  }

  return <div className="flex h-full flex-col bg-sidebar">
    <div className={cn('flex h-16 shrink-0 items-center px-5', collapsed && 'justify-center px-1')}>
      <Link to="/" onClick={onNavigate} className="flex min-w-0 items-center gap-2.5" aria-label={branding.appName}>
        <img alt="" src={branding.logoUrl || '/mark.svg'} className={cn('size-8 shrink-0 object-contain', branding.logoUrl && !collapsed && 'w-auto max-w-40')} />
        {!collapsed && !branding.logoUrl && <span className="truncate text-lg font-bold tracking-tight">{branding.appName}</span>}
      </Link>
    </div>
    <nav aria-label="Workspace" className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 pb-4 pt-2">
      {groups.filter(g => g !== 'Support').map(group => {
        const open = collapsed || (current?.group === group && group !== folded) || !closed.includes(group);
        return <section key={group} className="space-y-0.5">
          {group && !collapsed && <button className="eyebrow flex w-full items-center justify-between px-3 py-1 hover:text-foreground"
            aria-expanded={open} onClick={() => {
              setFolded(open ? group : '');
              setClosed(open ? [...new Set([...closed, group])] : closed.filter(g => g !== group));
            }}>
            {group}<ChevronDown className={cn('size-3.5 transition-transform', !open && '-rotate-90')} />
          </button>}
          {open && (group === 'Favourites' ? pinned : items.filter(i => i.group === group)).map(item => row(item, group === 'Favourites'))}
        </section>;
      })}
    </nav>
    <div className="shrink-0 border-t p-3">
      {items.filter(i => i.group === 'Support').map(item => row(item))}
      {onToggle && <Button variant="ghost" aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} onClick={onToggle}
        className={cn('w-full justify-start gap-3 px-3 text-[13px] text-muted-foreground', collapsed && 'justify-center px-0')}>
        {collapsed ? <PanelLeftOpen /> : <><PanelLeftClose />Collapse sidebar</>}
      </Button>}
    </div>
  </div>;
}
