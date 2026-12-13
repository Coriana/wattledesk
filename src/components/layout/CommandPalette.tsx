import { useEffect, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Clock3, Plus } from 'lucide-react';
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { useAuth } from '@/contexts/AuthContext';
import { usePermissions } from '@/contexts/PermissionContext';
import { supabase } from '@/integrations/supabase/client';
import { rankByName } from '@/shared/fuzzyMatch';
import type { Destination } from '@/lib/navigation';

export type Shortcut = { name: string; href: string };
type RecordPage = { results: (Shortcut & { detail?: string })[]; hasMore: boolean };
interface Props {
  items: Destination[];
  actions: Shortcut[];
  recent: Shortcut[];
  onClose: () => void;
}

export default function CommandPalette({ items, actions, recent, onClose }: Props) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { permissions } = usePermissions();
  const [text, setText] = useState('');
  const [term, setTerm] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setTerm(text.trim()), 200);
    return () => clearTimeout(timer);
  }, [text]);
  const currentText = text.trim();
  const { data, isFetching, isError, hasNextPage, fetchNextPage, isFetchingNextPage } = useInfiniteQuery({
    queryKey: ['search', user.id, term, permissions],
    enabled: term.length > 0,
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const result = await supabase.rpc<RecordPage>('search_records', { term, offset: pageParam });
      if (result.error) throw new Error(result.error.message);
      return result.data;
    },
    getNextPageParam: (lastPage, pages) => lastPage?.hasMore
      ? pages.reduce((count, page) => count + page.results.length, 0) : undefined,
  });
  function go(path: string) {
    onClose();
    navigate(path);
  }
  const matchingActions = rankByName(actions, currentText);
  const matchingPages = rankByName(items, currentText);
  const current = currentText.length > 0 && currentText === term;
  const records = current ? (data?.pages.flatMap(page => page.results) ?? [])
    .map(record => ({ record, item: items.find(i => record.href.startsWith(i.href + '/')) }))
    .filter(({ item }) => item) : [];
  const searching = currentText.length > 0 && (currentText !== term || isFetching);
  const hasItems = records.length > 0 || matchingActions.length > 0 || matchingPages.length > 0 || (!currentText && recent.length > 0);
  return <Dialog open onOpenChange={open => !open && onClose()}>
    <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-xl" aria-describedby={undefined}>
      <DialogTitle className="sr-only">Search workspace</DialogTitle>
      <Command shouldFilter={false} className="[&_[cmdk-item]]:gap-3 [&_[cmdk-item]]:py-2.5 [&_[cmdk-group-heading]]:py-2">
        <CommandInput autoFocus value={text} onValueChange={setText} placeholder="Search records, pages and actions…" className="h-14 pr-8" />
        <CommandList className="max-h-[60dvh] px-1 py-2">
          {current && isError && <p role="status" className="p-3 text-destructive">Record search failed. Try again.</p>}
          {searching && <p role="status" className="p-3 text-sm text-muted-foreground">Searching records…</p>}
          {!hasItems && !searching && !(current && isError) && <p className="p-3 text-sm text-muted-foreground">No matches. Try a name or number.</p>}
          {!currentText && recent.length > 0 && <CommandGroup heading="Recently viewed">
            {recent.map(r => <CommandItem key={r.href} value={r.href} onSelect={() => go(r.href)}><Clock3 className="size-4" />{r.name}</CommandItem>)}
          </CommandGroup>}
          {records.length > 0 && <CommandGroup heading="Records">
            {records.map(({ record, item }) => <CommandItem key={record.href} value={record.href} onSelect={() => go(record.href)}>
              <item.icon className="size-4 shrink-0" />
                <span className="min-w-0 break-words"><span>{record.name}</span>{record.detail && <span className="ml-2 text-xs text-muted-foreground">{record.detail}</span>}</span>
              <span className="ml-auto shrink-0 text-xs text-muted-foreground">{item.name}</span>
            </CommandItem>)}
            {hasNextPage && <CommandItem value="load-more-records" onSelect={() => fetchNextPage()} disabled={isFetchingNextPage}>
              {isFetchingNextPage ? 'Loading more…' : 'Load more records'}
            </CommandItem>}
          </CommandGroup>}
          {matchingActions.length > 0 && <CommandGroup heading="Quick actions">
            {matchingActions.map(a => <CommandItem key={a.href} value={a.href} onSelect={() => go(a.href)}><Plus className="size-4" />{a.name}</CommandItem>)}
          </CommandGroup>}
          <CommandGroup heading="Pages">
            {matchingPages.map(i => <CommandItem key={i.href} value={i.href} onSelect={() => go(i.href)}><i.icon className="size-4" />{i.name}</CommandItem>)}
          </CommandGroup>
        </CommandList>
        <div className="border-t px-4 py-3 text-xs text-muted-foreground">↑ ↓ Navigate · Enter Open · Esc Close</div>
      </Command>
    </DialogContent>
  </Dialog>;
}
