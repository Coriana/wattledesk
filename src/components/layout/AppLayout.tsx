import { Suspense, useCallback, useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useTheme } from 'next-themes';
import { BriefcaseBusiness, ChevronRight, Keyboard, LogOut, Menu, Monitor, Moon, Plus, Search, Sun, SunMedium, UserRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import MyProfileDialog from '@/components/MyProfileDialog';
import AppSidebar from '@/components/layout/AppSidebar';
import CommandPalette from '@/components/layout/CommandPalette';
import { LoadingState } from '@/components/shared/Workspace';
import { usePreference } from '@/hooks/usePreference';
import { useAuth } from '@/contexts/AuthContext';
import { usePermissions } from '@/contexts/PermissionContext';
import { useBranding } from '@/contexts/BrandingContext';
import { destinationFor, destinations } from '@/lib/navigation';
import { cn } from '@/lib/utils';
import type { Shortcut } from '@/components/layout/CommandPalette';

export default function AppLayout() {
  const { user, signOut } = useAuth();
  const { role, canRead, canWrite, isOwner } = usePermissions();
  const { branding } = useBranding();
  const { theme, setTheme } = useTheme();
  const { pathname } = useLocation();
  const [collapsed, setCollapsed] = usePreference('collapsed', false);
  const [compact, setCompact] = usePreference('compact', false);
  const [recent, setRecent] = usePreference<Shortcut[]>('recent', []);
  const [profile, setProfile] = useState(false);
  const [menu, setMenu] = useState(false);
  const [search, setSearch] = useState(false);
  const current = destinationFor(pathname);
  const items = destinations.filter(item => {
    if (item.href === '/payments') return canRead('payments') || canRead('purchases');
    if (!isOwner && ['/roles', '/api-keys'].includes(item.href)) return false;
    return !item.resource || canRead(item.resource);
  });
  const actions = items.filter(i => i.create && canWrite(i.resource)).map(i => ({ href: i.href + '/new', name: i.create }));
  const isNew = pathname.endsWith('/new');
  const allowed = items.includes(current) && (!isNew || canWrite(current.resource));
  const visibleRecent = recent.filter(r => items.includes(destinationFor(r.href)));
  const [record, setRecord] = useState({path:'',title:''});
  const setRecordTitle = useCallback((title:string)=>setRecord({path:pathname,title}),[pathname]);
  const recordTitle = record.path===pathname ? record.title : '';

  useEffect(() => {
    setMenu(false);
    window.scrollTo(0, 0);
  }, [pathname]);
  useEffect(() => {
    const title = recordTitle || current?.name || branding.appName;
    document.title = `${title} · ${branding.appName}`;
    if (recordTitle && !isNew && pathname !== current?.href && (recent[0]?.href !== pathname || recent[0].name !== title)) {
      setRecent([{ href: pathname, name: title }, ...recent.filter(r => r.href !== pathname)].slice(0, 6));
    }
  }, [recordTitle, branding.appName, current, isNew, pathname, recent, setRecent]);
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearch(open => !open);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

  const createMenu = (mobile = false) => actions.length > 0 && <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <Button aria-label="Create" className={cn('h-9 gap-1.5 px-3 shadow-sm', mobile && 'size-11 rounded-full p-0')}><Plus />{!mobile && 'Create'}</Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align={mobile ? 'center' : 'end'} className="w-48">
      {actions.map(action => <DropdownMenuItem key={action.href} asChild><Link to={action.href}>{action.name}</Link></DropdownMenuItem>)}
    </DropdownMenuContent>
  </DropdownMenu>;

  return <div className={cn('min-h-dvh lg:transition-[padding]', collapsed ? 'lg:pl-[68px]' : 'lg:pl-60', compact && 'compact')}>
    <a href="#workspace" className="sr-only focus:not-sr-only focus:fixed focus:z-50 focus:bg-background focus:p-4">Skip to content</a>
    <aside className={cn('fixed inset-y-0 left-0 z-30 hidden border-r lg:block', collapsed ? 'w-[68px]' : 'w-60')}>
      <AppSidebar items={items} current={current} collapsed={collapsed} onToggle={() => setCollapsed(!collapsed)} />
    </aside>
    <Sheet open={menu} onOpenChange={setMenu}>
      <SheetContent side="left" className="nav-sheet w-72 p-0" aria-describedby={undefined}>
        <SheetTitle className="sr-only">Menu</SheetTitle>
        <AppSidebar items={items} current={current} onNavigate={() => setMenu(false)} />
      </SheetContent>
    </Sheet>
    <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b bg-card px-4 sm:h-16 lg:px-8">
      <button aria-label="Open menu" onClick={() => setMenu(true)} className="p-1 lg:hidden"><Menu className="size-5" /></button>
      <nav aria-label="Breadcrumbs" className="flex min-w-0 flex-1 items-center gap-2 text-sm">
        <Link className="hidden max-w-48 truncate text-muted-foreground hover:text-foreground xl:block" to="/">{branding.companyName}</Link>
        <ChevronRight className="hidden size-3.5 shrink-0 text-muted-foreground xl:block" />
        <Link to={current?.href || '/'} className="shrink-0 font-medium">{current?.name}</Link>
        {current?.href !== pathname && <><ChevronRight className="size-3.5 shrink-0 text-muted-foreground" /><span className="truncate">{isNew ? 'New' : recordTitle || 'Details'}</span></>}
      </nav>
      <button className="hidden h-9 items-center gap-2 rounded-lg border bg-canvas px-3 text-[13px] text-muted-foreground hover:border-input sm:flex lg:w-60"
        onClick={() => setSearch(true)}><Search className="size-4" />Search anything<kbd className="ml-auto rounded border bg-card px-1 text-xs">{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}</kbd></button>
      <div className="hidden lg:block">{createMenu()}</div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button aria-label="Profile and preferences" className="flex size-9 items-center justify-center rounded-full bg-accent text-sm font-semibold uppercase text-accent-foreground">
            {(user.full_name || user.email).split(' ').slice(0, 2).map(n => n[0]).join('')}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-64" align="end">
          <DropdownMenuLabel className="truncate">{user.email}<span className="block text-xs font-normal text-muted-foreground">{role?.name}</span></DropdownMenuLabel>
          <DropdownMenuItem onSelect={() => setProfile(true)}><UserRound />My profile</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setSearch(true)}><Keyboard />Command palette</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="eyebrow">Appearance</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={theme} onValueChange={setTheme}>
            <DropdownMenuRadioItem value="light"><Sun />Light</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="dark"><Moon />Dark</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="system"><Monitor />System</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <DropdownMenuCheckboxItem checked={compact} onCheckedChange={setCompact}>Compact tables</DropdownMenuCheckboxItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void signOut()}><LogOut />Sign out</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
    <main id="workspace" tabIndex={-1} className="workspace mx-auto max-w-[1680px] p-4 pb-28 sm:p-6 sm:pb-28 lg:p-8">
      {allowed ? <Suspense key={pathname} fallback={<LoadingState />}><Outlet context={{ setRecordTitle, recent: visibleRecent }} /></Suspense> :
        <section className="panel space-y-3 p-6"><h1>Access restricted</h1><p>Your role doesn't include this action.</p><Link to="/" className="quiet-link">Return to Today</Link></section>}
    </main>
    <nav aria-label="Quick navigation" className="fixed inset-x-0 bottom-0 z-20 flex items-center justify-around border-t bg-card px-1 pb-[max(env(safe-area-inset-bottom),8px)] pt-2 text-xs text-muted-foreground lg:hidden [&>a]:flex [&>a]:min-w-14 [&>a]:flex-col [&>a]:items-center [&>a]:gap-1 [&>a.active]:text-primary">
      <NavLink to="/"><SunMedium className="size-5" />Today</NavLink>
      {canRead('jobs') && <NavLink to="/jobs"><BriefcaseBusiness className="size-5" />Jobs</NavLink>}
      {createMenu(true)}
      <button className="flex min-w-14 flex-col items-center gap-1" onClick={() => setSearch(true)}><Search className="size-5" />Search</button>
      <button className="flex min-w-14 flex-col items-center gap-1" onClick={() => setMenu(true)}><Menu className="size-5" />More</button>
    </nav>
    {search && <CommandPalette items={items} actions={actions} recent={visibleRecent} onClose={() => setSearch(false)} />}
    <MyProfileDialog open={profile} onOpenChange={setProfile} />
  </div>;
}
