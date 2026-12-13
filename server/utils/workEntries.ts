import { getDatabase } from '../db/database.js';

/** Job editors may only change standalone, unbilled time and expenses. */
export function workEntryLocked(table: string, method: string, id: string | undefined, body: unknown) {
  if (table !== 'timesheets' && table !== 'expenses') return false;
  const rows = Array.isArray(body) ? body : [body];
  if (table === 'expenses' && rows.some(row => Object.keys(row ?? {}).some(key => key.toLowerCase() === 'purchase_id'))) return true;
  if (method === 'POST') return false;
  if (!id) return true;

  const db = getDatabase();
  if (table === 'expenses' && db.prepare('SELECT 1 FROM expenses WHERE id=? AND purchase_id IS NOT NULL').get(id)) return true;
  const column = table === 'timesheets' ? 'timesheet_id' : 'expense_id';
  return !!db.prepare(`SELECT 1 FROM invoice_lines l JOIN invoices i ON i.id=l.invoice_id
    WHERE l.${column}=? AND i.status!='void' LIMIT 1`).get(id);
}
