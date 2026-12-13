import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Clock3, Plus } from 'lucide-react';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import type { Destination } from '@/lib/navigation';

export type Shortcut = { name: string; href: string };
interface Props {
  items: Destination[];
  actions: Shortcut[];
  recent: Shortcut[];
  onClose: () => void;
}

export default function CommandPalette({ items, actions, recent, onClose }: Props) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [text, setText] = useState('');
  const [term, setTerm] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setTerm(text.trim()), 200);
    return () => clearTimeout(timer);
  }, [text]);
  const { data, isFetching, isError } = useQuery({
    queryKey: ['search', user.id, term],
    enabled: term.length > 0,
    queryFn: async () => {
      const result = await supabase.rpc<Shortcut[]>('search_records', { term });
      if (result.error) throw new Error(result.error.message);
      return result.data;
    },
  });
  function go(path: string) {
    onClose();
    navigate(path);
  }
  const matches = (item: Shortcut) => item.name.toLowerCase().includes(text.trim().toLowerCase());
  return <Dialog open onOpenChange={open => !open && onClose()}>
    <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-xl" aria-describedby={undefined}>
      <DialogTitle className="sr-only">Search workspace</DialogTitle>
      <Command shouldFilter={false} className="[&_[cmdk-item]]:gap-3 [&_[cmdk-item]]:py-2.5 [&_[cmdk-group-heading]]:py-2">
        <CommandInput autoFocus value={text} onValueChange={setText} placeholder="Search records, pages and actions…" className="h-14 pr-8" />
        <CommandList className="max-h-[60dvh] px-1 py-2">
          {isError && <p className="p-3 text-destructive">Record search failed. Try again.</p>}
          <CommandEmpty>{isFetching || term !== text.trim() ? 'Searching…' : 'No matches. Try a name or number.'}</CommandEmpty>
          {!text && recent.length > 0 && <CommandGroup heading="Recently viewed">
            {recent.map(r => <CommandItem key={r.href} value={r.href} onSelect={() => go(r.href)}><Clock3 className="size-4" />{r.name}</CommandItem>)}
          </CommandGroup>}
          {text && data?.length > 0 && <CommandGroup heading="Records">
            {data.map(record => {
              const item = items.find(i => record.href.startsWith(i.href + '/'));
              return item && <CommandItem key={record.href} value={record.href} onSelect={() => go(record.href)}>
                <item.icon className="size-4" />{record.name}<span className="ml-auto text-xs text-muted-foreground">{item.name}</span>
              </CommandItem>;
            })}
          </CommandGroup>}
          {actions.some(matches) && <CommandGroup heading="Quick actions">
            {actions.filter(matches).map(a => <CommandItem key={a.href} value={a.href} onSelect={() => go(a.href)}><Plus className="size-4" />{a.name}</CommandItem>)}
          </CommandGroup>}
          <CommandGroup heading="Pages">
            {items.filter(matches).map(i => <CommandItem key={i.href} value={i.href} onSelect={() => go(i.href)}><i.icon className="size-4" />{i.name}</CommandItem>)}
          </CommandGroup>
        </CommandList>
        <div className="border-t px-4 py-3 text-xs text-muted-foreground">↑ ↓ Navigate · Enter Open · Esc Close</div>
      </Command>
    </DialogContent>
  </Dialog>;
}
