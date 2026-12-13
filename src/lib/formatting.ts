import { format, parseISO } from 'date-fns';

export const dayKey = (date = new Date()) => format(date, 'yyyy-MM-dd');
export const humanize = (value: string) => value ? value.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase()) : '—';
export function displayDate(value?: string | null, pattern = 'd MMM yyyy') {
  if (!value) return '—';
  const date = parseISO(value);
  return Number.isNaN(date.getTime()) ? '—' : format(date, pattern);
}

export function downloadCsv(name: string, rows: unknown[][]) {
  function cell(value: unknown) {
    let text = String(value ?? '');
    if (typeof value === 'string' && /^\s*[+=@-]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  }
  const csv = rows.map(row => row.map(cell).join(',')).join('\r\n');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  link.download = `${name}-${dayKey()}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
