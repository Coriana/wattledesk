import { useEffect, useState } from 'react';
import { Check, ChevronsUpDown, Save, Trash2 } from 'lucide-react';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import type { ComponentProps, ReactNode } from 'react';

export function Field({ label, ...props }: ComponentProps<typeof Input> & { label: string }) {
  return <label className="grid min-w-0 gap-2 text-sm font-medium">{label}{props.required ? ' *' : ''}<Input {...props} className={cn('font-normal', props.className)} /></label>;
}

export function Picker({ label, value, options, onChange, required, disabled }: {
  label: string; value?: string; options: { id: string; name: string }[];
  onChange: (value: string | null) => void; required?: boolean; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const choose = (id: string | null) => { onChange(id); setOpen(false); };
  return <div className="min-w-0 space-y-2">
    <div className="text-sm font-medium">{label}{required && ' *'}</div>
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" type="button" role="combobox" disabled={disabled} aria-label={label} aria-expanded={open} className="w-full justify-between px-3 font-normal">
          <span className="truncate">{options.find(o => o.id === value)?.name || `Select ${label.toLowerCase()}`}</span><ChevronsUpDown className="opacity-60" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] p-0">
        <Command><CommandInput placeholder={`Find ${label.toLowerCase()}…`} /><CommandList>
          <CommandEmpty>No matches</CommandEmpty>
          {!required && <CommandItem onSelect={() => choose(null)}>None</CommandItem>}
          {options.map(o => <CommandItem key={o.id} value={o.id} keywords={[o.name]} onSelect={() => choose(o.id)}>
            {o.name}{value === o.id && <Check className="ml-auto size-4" />}
          </CommandItem>)}
        </CommandList></Command>
      </PopoverContent>
    </Popover>
  </div>;
}

export function ConfirmDelete({ title, description, onConfirm, children }: { title: string; description: string; onConfirm: () => void; children?: ReactNode }) {
  return <AlertDialog>
    <AlertDialogTrigger asChild>{children || <Button type="button" variant="ghost" size="icon" aria-label={title} className="text-destructive"><Trash2 /></Button>}</AlertDialogTrigger>
    <AlertDialogContent>
      <AlertDialogHeader><AlertDialogTitle>{title}</AlertDialogTitle><AlertDialogDescription>{description}</AlertDialogDescription></AlertDialogHeader>
      <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={onConfirm}>Delete</AlertDialogAction></AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
}

export function SaveBar({ pending, dirty = true, cancel, label = 'Save', children }: { pending: boolean; dirty?: boolean; cancel: () => void; label?: string; children?: ReactNode }) {
  useEffect(() => {
    if (!dirty || pending) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, pending]);
  return <div className="panel sticky bottom-20 z-10 flex flex-wrap items-center gap-2 p-3 shadow-md lg:bottom-4">
    {children}<span className="mr-auto text-xs text-muted-foreground">{dirty && !pending && 'Unsaved changes'}</span>
    <Button variant="outline" type="button" disabled={pending} onClick={cancel}>Cancel</Button>
    <Button type="submit" disabled={pending}><Save />{pending ? 'Saving…' : label}</Button>
  </div>;
}
