import { format, parseISO } from 'date-fns';

export const dayKey = (date = new Date()) => format(date, 'yyyy-MM-dd');
export const humanize = (value: string) => value ? value.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase()) : '—';
export function displayDate(value?: string | null, pattern = 'd MMM yyyy') {
  if (!value) return '—';
  const date = parseISO(value);
  return Number.isNaN(date.getTime()) ? '—' : format(date, pattern);
}
