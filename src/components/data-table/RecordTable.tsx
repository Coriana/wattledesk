import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { hashKey, useQuery, useQueryClient } from '@tanstack/react-query';
import { functionalUpdate, getCoreRowModel, useReactTable } from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ArrowUpDown, Bookmark, Check, ChevronLeft, ChevronRight, Columns3, Download, Eye, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { EmptyState, ErrorState, LoadingState, StatusBadge } from '@/components/shared/Workspace';
import { usePreference } from '@/hooks/usePreference';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { useBranding } from '@/contexts/BrandingContext';
import { usePermissions } from '@/contexts/PermissionContext';
import { supabase } from '@/integrations/supabase/client';
import { downloadCsv } from '@/lib/csv';
import { dayKey, displayDate, humanize } from '@/lib/formatting';
import { destinationFor } from '@/lib/navigation';
import { cn } from '@/lib/utils';
import type { ReactNode } from 'react';

export type RecordRow = { id: string } & Record<string, string | number>;
type Column = readonly [field: string, label: string, format?: 'money' | 'date' | 'badge' | 'number' | 'code' | 'rate'];
interface Props {
  resource: string;
  columns: Column[];
  filters?: Record<string, Record<string, string>>;
  additionalFilters?: string[];
  summary?: string;
  initialSort?: string;
  empty?: ReactNode;
  bulk?: (rows: RecordRow[], refresh: () => void) => ReactNode;
  selectionLimit?: number;
  rowActions?: (row: RecordRow) => ReactNode;
  recordPath?: (row: RecordRow) => string;
}

interface Page {
  rows: RecordRow[];
  total: number;
  facets: Record<string, string[]>;
  statusCounts?: Record<string, number>;
}

async function fetchPage(body: object): Promise<Page> {
  const result = await supabase.functions.invoke('workspace/list', { body });
  if (result.error) throw new Error(result.error.message);
  return result.data;
}

export default function RecordTable({ resource, columns, filters = {}, additionalFilters = [], summary, initialSort = 'name', empty, bulk, selectionLimit, rowActions, recordPath }: Props) {
  const [params, setParams] = useSearchParams();
  const { pathname, search: query } = useLocation();
  const { formatCurrency } = useBranding();
  const { canWrite, permissions } = usePermissions();
  const cache = useQueryClient();
  const destination = destinationFor(pathname);
  const { user } = useAuth();
  const { toast } = useToast();
  const [views, saveViews] = usePreference<string[]>(resource + ':views', []);
  const [visibility, saveVisibility] = usePreference<Record<string, boolean>>(resource + ':columns', {});
  const [preview, setPreview] = useState<RecordRow>();
  const [selected, setSelected] = useState(() => new Map<string, RecordRow>());
  const [exporting, setExporting] = useState(false);
  const q = params.get('q') || '';
  const [search, setSearch] = useState(q);
  const limit = 25;
  const page = Math.max(1, parseInt(params.get('page')) || 1);
  const order = params.get('sort') || initialSort;
  const sort = order.replace(/^-/, '');
  const descending = order.startsWith('-');
  const applied = Object.fromEntries([...Object.keys(filters), ...additionalFilters].filter(k => params.get(k)).map(k => [k, params.get(k)]));
  const request = { resource, search: q, filters: applied, sort, descending, offset: (page-1)*limit, limit };
  const { data, error, refetch, isLoading } = useQuery({
    queryKey: ['list', user.id, request, permissions],
    queryFn: () => fetchPage(request),
  });
  const update = useCallback((key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (key !== 'page') next.delete('page');
    if (value) next.set(key, value); else next.delete(key);
    setParams(next, { replace: true });
  }, [params, setParams]);
  useEffect(() => { setSearch(q); }, [q]);
  useEffect(() => {
    if (search === q) return;
    const timer = setTimeout(() => update('q', search), 250);
    return () => clearTimeout(timer);
  }, [search, q, update]);
  // The table only knows about the current server page. Keep the records behind
  // selected IDs for bulk actions and CSV, scoped to the current result set.
  const scope = hashKey([user.id, permissions, resource, q, applied]);
  useEffect(() => { setSelected(new Map()); }, [scope]);
  useEffect(() => {
    if (!data) return;
    setSelected(previous => {
      const changed = data.rows.filter(row => previous.has(row.id) && previous.get(row.id) !== row);
      if (!changed.length) return previous;
      const next = new Map(previous);
      for (const row of changed) next.set(row.id, row);
      return next;
    });
  }, [data]);
  const pageSelection = Object.fromEntries((data?.rows ?? []).filter(row => selected.has(row.id)).map(row => [row.id, true]));
  const table = useReactTable({
    data: data?.rows ?? [],
    columns: columns.map(([field, label], index) => ({ id: field, accessorKey: field, header: label, enableHiding: index > 0, minSize: 100, size: index ? 132 : 240 })),
    getCoreRowModel: getCoreRowModel(),
    getRowId: row => row.id,
    manualSorting: true,
    manualPagination: true,
    state: { columnVisibility: visibility, rowSelection: pageSelection },
    onRowSelectionChange: updater => {
      const checked = functionalUpdate(updater, pageSelection);
      const next = new Map(selected);
      for (const row of data.rows) {
        if (checked[row.id]) next.set(row.id, row);
        else next.delete(row.id);
      }
      if (selectionLimit && next.size > selectionLimit) {
        toast({ title: `Select up to ${selectionLimit} ${resource} at a time`, description: 'Deselect some records or choose individual rows.' });
        return;
      }
      setSelected(next);
    },
    onColumnVisibilityChange: updater => saveVisibility(typeof updater === 'function' ? updater(visibility) : updater),
  });
  const chosen = Array.from(selected.values());
  const otherPages = chosen.length - Object.keys(pageSelection).length;
  const pageCheckbox = <Checkbox aria-label="Select page"
    checked={table.getIsSomePageRowsSelected() ? 'indeterminate' : table.getIsAllPageRowsSelected()}
    onCheckedChange={value => table.toggleAllPageRowsSelected(value === true)} />;
  function refresh() {
    setSelected(new Map());
    void cache.invalidateQueries({ queryKey: ['list', user.id, { resource }] });
  }
  const visible = columns.filter(([field]) => visibility[field] !== false);
  const first = columns[0][0];
  const dirty = Boolean(q || Object.keys(applied).length);
  const view = params.toString();
  const saved = views.includes(view);
  const name = resource==='kb'?'Articles':humanize(resource);
  const href = (row: RecordRow) => recordPath ? recordPath(row) : `${pathname.replace(/\/$/, '')}/${row.id}`;
  const clear = () => setParams(params.has('tab') ? {tab:params.get('tab')} : {});
  const total = data?.total ?? 0;
  const statusCounts = data?.statusCounts;
  const allStatuses = statusCounts && Object.values(statusCounts).reduce((sum, n) => sum + n, 0);

  useEffect(() => {
    if (data && page > 1 && request.offset >= total) update('page', String(Math.max(1, Math.ceil(total / limit))));
  }, [data, page, request.offset, total, update]);

  function render(row: RecordRow, [field, , type]: Column) {
    const value = row[field];
    if (value == null || value === '') return '—';
    if (type === 'money') return formatCurrency(Number(value));
    if (type === 'rate') return `${formatCurrency(Number(value))} / ${row.default_billing_frequency || 'monthly'}`;
    if (type === 'date') return displayDate(String(value));
    if (type === 'badge') return <StatusBadge value={String(value)} />;
    if (type === 'code') return <span className="font-mono text-xs">{value}</span>;
    return value;
  }
  async function handleExport() {
    setExporting(true);
    try {
      const records = [...chosen];
      if (!records.length) {
        for (let offset = 0; offset < total; offset += 500) {
          const result = await fetchPage({ ...request, limit: 500, offset });
          records.push(...result.rows);
        }
      }
      downloadCsv(`${resource}-${dayKey()}.csv`, visible.map(([,label]) => label),
        records.map(row => visible.map(([field]) => row[field])));
    } catch {
      toast({ title: 'Could not export records', variant: 'destructive' });
    } finally { setExporting(false); }
  }
  function open(row: RecordRow) {
    if (!href(row)) return <button className="text-left font-medium hover:text-primary" onClick={()=>setPreview(row)}>{row[first] || 'View details'}</button>;
    return <Link to={href(row)} state={{ from: pathname + query }} onClick={() => sessionStorage.setItem(`scroll:${pathname+query}`, String(window.scrollY))}
      className="flex min-w-0 items-center gap-3 font-medium hover:text-primary hover:underline">
      {row.image_url && <img className="size-9 rounded-md object-cover" loading="lazy" src={String(row.image_url)} alt="" />}
      <span className="min-w-0 break-words">{row[first]}{summary && row[summary] && <span className="mt-0.5 block text-xs font-normal text-muted-foreground">{row[summary]}</span>}</span>
    </Link>;
  }
  useEffect(() => {
    const key = `scroll:${pathname+query}`;
    if (data && sessionStorage.getItem(key)) {
      window.scrollTo(0, Number(sessionStorage.getItem(key)));
      sessionStorage.removeItem(key);
    }
  }, [data, pathname, query]);
  return <div className="space-y-3">
    {views.length > 0 && <div className="flex flex-wrap gap-2">{views.map(v => <div key={v} className={cn('flex items-center gap-1 rounded-lg border bg-card pl-3 text-xs', v === view && 'bg-accent text-accent-foreground')}>
      <button className="py-2" onClick={() => setParams(v)}>{Array.from(new URLSearchParams(v)).map(([k,x]) => `${humanize(k)}: ${humanize(x)}`).join(' · ') || 'All records'}</button>
      <button aria-label="Remove saved view" className="p-2" onClick={() => saveViews(views.filter(item => item !== v))}><X className="size-3" /></button>
    </div>)}</div>}
    <div className="panel">
      <div className="flex flex-wrap items-center gap-2 border-b p-3">
        <div className="relative min-w-40 flex-1 max-sm:basis-full">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label={`Search ${resource}`} className="h-9 max-w-md pl-9" value={search} onChange={e => setSearch(e.target.value)} placeholder={`Search ${resource}…`} />
        </div>
        {Object.entries(filters).filter(([field]) => !(statusCounts && field === 'status')).map(([field, options]) => <select key={field} aria-label={humanize(field)} className="h-9 max-w-full rounded-lg border bg-card px-2 text-[13px] font-medium max-sm:h-11"
          value={params.get(field) || ''} onChange={e => update(field,e.target.value)}>
          <option value="">{humanize(field)}: All</option>
          {Object.entries({...Object.fromEntries((data?.facets[field] || []).map(v=>[v,v])),...options}).map(([v,label]) => <option key={v} value={v}>{label}</option>)}
        </select>)}
        {dirty && <Button size="sm" variant="ghost" onClick={clear}>Clear</Button>}
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button size="icon" variant="outline" className="size-9" aria-label="Columns" title="Columns"><Columns3 /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">{table.getAllLeafColumns().map(col => <DropdownMenuCheckboxItem key={col.id} disabled={!col.getCanHide()} checked={col.getIsVisible()} onCheckedChange={col.toggleVisibility}>{String(col.columnDef.header)}</DropdownMenuCheckboxItem>)}</DropdownMenuContent>
        </DropdownMenu>
        <Button size="icon" variant="outline" className="size-9" aria-label="Save view" title="Save view" disabled={saved} onClick={() => saveViews([...views,view])}>{saved ? <Check /> : <Bookmark />}</Button>
        <Button size="sm" variant="outline" onClick={handleExport} disabled={exporting || total === 0 || !!error}
          title={chosen.length ? 'Export selected records' : 'Export all matching records'}><Download />{exporting ? 'Exporting…' : 'CSV'}</Button>
      </div>
      {statusCounts && (allStatuses > 0 || applied.status) && <div role="group" aria-label="Filter by status" className="flex flex-wrap gap-2 border-b p-3">
        {Object.entries({ '': 'All', ...filters.status }).map(([value, label]) => {
          const count = value ? value.split('|').reduce((n, key) => n + (statusCounts[key] || 0), 0) : allStatuses;
          const active = (applied.status || '') === value;
          if (value && !count && !active) return null;
          return <Button key={value} size="sm" variant={active ? 'default' : 'outline'} className="rounded-full"
            aria-pressed={active} onClick={() => update('status', value)}>{label} ({count})</Button>;
        })}
      </div>}
      {chosen.length > 0 && !error && <div className="flex flex-wrap items-center gap-3 bg-accent px-4 py-2 text-sm">
        <span role="status">{chosen.length} selected{otherPages > 0 && data && ` · ${otherPages} on other pages`}</span>
        {bulk?.(chosen, refresh)}
        <Button size="sm" variant="ghost" onClick={() => setSelected(new Map())}>Deselect all</Button>
      </div>}
      {isLoading ? <LoadingState /> : error ? <ErrorState message={`Couldn't load ${resource}`} retry={refetch} /> : !data?.rows.length ?
        <EmptyState title={dirty ? `No matching ${name.toLowerCase()}` : `No ${name.toLowerCase()} yet`}>
          {dirty ? <Button variant="outline" onClick={clear}>Clear filters</Button> : <>
            {empty}
            {destination?.create && destination.resource === resource && canWrite(resource) &&
              <div className="mt-3"><Button size="sm" variant="outline" asChild><Link to={`${destination.href}/new`}>{destination.create}</Link></Button></div>}
          </>}
        </EmptyState> :
        <>
          <div className="hidden max-h-[65vh] overflow-auto md:block">
            <table className="w-full text-left text-[13px]">
              <colgroup>
                <col />
                {table.getVisibleLeafColumns().map(col => <col key={col.id} width={col.getSize()} />)}
                <col />
              </colgroup>
              <thead className="sticky top-0 z-10 bg-card">
                <tr className="border-b">
                  <th className="w-10 pl-4">{pageCheckbox}</th>
                  {table.getHeaderGroups()[0].headers.map((header,i) => {
                    const field = header.column.id;
                    const Icon = field !== sort ? ArrowUpDown : descending ? ArrowDown : ArrowUp;
                    return <th key={field} aria-sort={sort === field ? descending ? 'descending' : 'ascending' : 'none'} className="relative px-3">
                      <button className={cn('flex w-full items-center gap-1 whitespace-nowrap hover:text-foreground', ['money','number','rate'].includes(visible[i][2]) && 'justify-end')} onClick={() => update('sort', sort === field && !descending ? `-${field}` : field)}>
                        {visible[i][1]}<Icon className={cn('size-3', field !== sort && 'opacity-50')} />
                      </button>
                      <div onMouseDown={header.getResizeHandler()} onTouchStart={header.getResizeHandler()} className="absolute inset-y-2 right-0 w-1 cursor-col-resize touch-none hover:bg-primary" />
                    </th>;
                  })}
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody className="divide-y">{table.getRowModel().rows.map(row => <tr className={cn('hover:bg-muted/50',row.getIsSelected() && 'bg-accent')} key={row.id}>
                <td className="pl-4"><Checkbox aria-label={`Select ${row.original[first]}`} checked={row.getIsSelected()} onCheckedChange={v => row.toggleSelected(Boolean(v))} /></td>
                {visible.map((col,i) => <td key={col[0]} className={cn('px-3', ['money','number','rate'].includes(col[2]) && 'text-right', i === 0 && 'min-w-44')}>{i ? render(row.original,col) : open(row.original)}</td>)}
                <td className="pr-3"><div className="flex items-center justify-end gap-1">{rowActions?.(row.original)}<Button size="icon" className="size-8 text-muted-foreground" variant="ghost" aria-label={`Preview ${row.original[first]}`} onClick={() => setPreview(row.original)}><Eye /></Button></div></td>
              </tr>)}</tbody>
            </table>
          </div>
          <div className="divide-y md:hidden">
            <div className="flex items-center justify-between gap-3 px-4 py-2">
              <label className="flex shrink-0 items-center gap-2 text-xs">{pageCheckbox}Select page</label>
              <select aria-label="Sort records" className="min-w-0 rounded border bg-card p-2" value={order} onChange={e => update('sort',e.target.value)}>
                {!visible.some(([field]) => field === sort) && <option value={order}>Newest first</option>}
                {visible.flatMap(([field,label]) => [<option key={field} value={field}>{label} ↑</option>,<option key={'-'+field} value={'-'+field}>{label} ↓</option>])}
              </select>
            </div>
            {table.getRowModel().rows.map(row => <div key={row.id} className="space-y-2 px-4 py-3">
              <div className="flex items-center gap-2"><Checkbox className="!min-h-4" aria-label={`Select ${row.original[first]}`} checked={row.getIsSelected()} onCheckedChange={v => row.toggleSelected(Boolean(v))} />{open(row.original)}
                <Button className="ml-auto shrink-0" variant="ghost" size="icon" aria-label={`Preview ${row.original[first]}`} onClick={() => setPreview(row.original)}><Eye /></Button>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">{visible.slice(1).filter(col => row.original[col[0]] != null).map(col => <span key={col[0]} className="break-all">{col[2] !== 'badge' && <span className="mr-1 text-muted-foreground">{col[1]}</span>}{render(row.original,col)}</span>)}</div>
              {rowActions?.(row.original)}
            </div>)}
          </div>
        </>}
      {total > 0 && <div className="flex items-center gap-2 border-t px-4 py-2 text-xs text-muted-foreground">
        <span className="mr-auto">{request.offset+1}–{Math.min(page*limit,total)} of {total} {name.toLowerCase()}</span>
        <Button size="icon" className="size-8" variant="outline" aria-label="Previous page" disabled={page===1} onClick={() => update('page', String(page-1))}><ChevronLeft /></Button>
        {page} / {Math.ceil(total/limit)}
        <Button size="icon" className="size-8" variant="outline" aria-label="Next page" disabled={page*limit>=total} onClick={() => update('page',String(page+1))}><ChevronRight /></Button>
      </div>}
    </div>
    <Sheet open={Boolean(preview)} onOpenChange={v => !v && setPreview(undefined)}>
      <SheetContent className="!max-h-dvh w-full overflow-auto" aria-describedby={undefined}>
        <SheetTitle className="break-words pr-6">{preview?.[first]}</SheetTitle>
        {preview && <><dl className="my-6 divide-y">{columns.slice(1).map(col => <div key={col[0]} className="flex justify-between gap-3 py-3"><dt className="text-muted-foreground">{col[1]}</dt><dd className="break-all">{render(preview,col)}</dd></div>)}</dl>
          {href(preview) ? <Button asChild><Link to={href(preview)} state={{ from:pathname + query }}>Open record</Link></Button> : rowActions?.(preview)}</>}
      </SheetContent>
    </Sheet>
  </div>;
}
