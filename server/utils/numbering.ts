import { getDatabase, transaction } from '../db/database.js';

// Previews never reserve numbers. Re-read the counter inside the save
// transaction and skip numbers already used by imports or manual entries.
function nextNumber(kind: 'invoice' | 'job', reserve: boolean) {
  const db = getDatabase();
  const settings = db.prepare(`
    SELECT id, ${kind}_prefix AS prefix, ${kind}_next_number AS counter
    FROM company_settings LIMIT 1
  `).get() as { id: string; prefix: string | null; counter: number | null };
  if (!settings) throw new Error('Company settings are missing.');

  const prefix = settings.prefix ?? (kind === 'invoice' ? 'INV-' : 'JOB-');
  const exists = db.prepare(`SELECT 1 FROM ${kind}s WHERE ${kind}_number = ? LIMIT 1`);
  let counter = settings.counter ?? 1;
  let number: string;
  do {
    if (!Number.isSafeInteger(counter) || counter < 1 || counter === Number.MAX_SAFE_INTEGER) {
      throw new Error(`Invalid ${kind} counter. Choose a positive starting number.`);
    }
    number = `${prefix}${String(counter++).padStart(5, '0')}`;
  } while (exists.get(number));

  if (reserve) {
    db.prepare(`UPDATE company_settings SET ${kind}_next_number = ? WHERE id = ?`).run(counter, settings.id);
  }
  return number;
}

export const previewInvoiceNumber = () => nextNumber('invoice', false);
export const previewJobNumber = () => nextNumber('job', false);
export const allocateInvoiceNumber = () => transaction(() => nextNumber('invoice', true));
export const allocateJobNumber = () => transaction(() => nextNumber('job', true));
