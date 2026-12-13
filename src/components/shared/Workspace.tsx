import { Link } from 'react-router-dom';
import { ArrowUpRight, CircleAlert, Inbox, RotateCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { humanize } from '@/lib/formatting';
import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

export function PageHeader({ title, description, children, label }: { title: ReactNode; description?: ReactNode; children?: ReactNode; label?: ReactNode }) {
  return <div className="flex flex-wrap items-center justify-between gap-4">
    <div className="min-w-0 space-y-1">
      {label && <div className="eyebrow">{label}</div>}
      <h1>{title}</h1>
      {description && <div className="text-sm text-muted-foreground">{description}</div>}
    </div>
    {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
  </div>;
}

export function StatusBadge({ value }: { value: string }) {
  const tone = ['paid','active','resolved','available','complete','in_service','reconciled'].includes(value)
    ? 'bg-success/10 text-success'
    : ['critical','overdue','written_off','out_of_stock'].includes(value)
      ? 'bg-destructive/10 text-destructive'
      : ['on_hold','low_stock','high','partially_paid','open','assigned','pending'].includes(value)
        ? 'bg-warning/10 text-warning'
        : ['in_progress','sent','prospect','medium'].includes(value) ? 'bg-accent text-accent-foreground' : 'bg-muted text-muted-foreground';
  return <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-1 text-xs font-medium leading-none', tone)}>
    <span className="size-1.5 rounded-full bg-current" />{humanize(value)}
  </span>;
}

export function Metric({ label, value, note, href, icon: Icon }: { label: string; value: ReactNode; note?: ReactNode; href?: string; icon?: LucideIcon }) {
  const body = <>
    <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground sm:text-[13px]">
      {Icon && <Icon className="size-4 shrink-0" />}{label}
      {href && <ArrowUpRight className="ml-auto hidden size-4 opacity-0 group-hover:opacity-100 sm:block" />}
    </div>
    <div className="money mt-2 break-words text-xl font-semibold tracking-tight xl:text-2xl">{value}</div>
    {note && <div className="mt-1 text-xs text-muted-foreground">{note}</div>}
  </>;
  return href ? <Link to={href} className="panel group p-4 hover:border-primary/50 hover:bg-accent/30">{body}</Link> : <div className="panel p-4">{body}</div>;
}

export function LoadingState() {
  return <div className="space-y-3 p-4" role="status">
    <span className="sr-only">Loading…</span>
    {[0,1,2,3].map(i => <Skeleton key={i} className="h-10" />)}
  </div>;
}

export function EmptyState({ title, children, icon: Icon = Inbox }: { title: string; children?: ReactNode; icon?: LucideIcon }) {
  return <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
    <Icon className="mb-1 size-6 text-muted-foreground" />
    <div className="font-medium">{title}</div>
    {children && <div className="text-sm text-muted-foreground">{children}</div>}
  </div>;
}

export function ErrorState({ message, retry }: { message: string; retry: () => void }) {
  return <div role="alert"><EmptyState title={message} icon={CircleAlert}>
    <Button size="sm" variant="outline" onClick={retry}><RotateCw />Try again</Button>
  </EmptyState></div>;
}
