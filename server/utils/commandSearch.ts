import type Database from 'better-sqlite3';
import { fuzzyScore } from '../shared/fuzzyMatch.js';

type Row = { id: string; name: string; detail: string | null };
export type SearchResult = { name: string; detail?: string; href: string };

// SQL and routes are fixed here, never supplied by the caller.
const sources = [
  { resource: 'jobs', route: 'jobs', sql: 'SELECT id, name, job_number AS detail FROM jobs' },
  { resource: 'clients', route: 'clients', sql: 'SELECT id, name, trading_name AS detail FROM clients' },
  { resource: 'clients', route: 'contacts', sql: 'SELECT id, name, email AS detail FROM contacts' },
  { resource: 'inventory', route: 'inventory', sql: 'SELECT id, name, sku AS detail FROM items' },
  { resource: 'assets', route: 'assets', sql: 'SELECT id, name, asset_tag AS detail FROM assets' },
  { resource: 'vendors', route: 'vendors', sql: 'SELECT id, name, NULL AS detail FROM vendors' },
  { resource: 'issues', route: 'issues', sql: 'SELECT id, title AS name, NULL AS detail FROM issues' },
  { resource: 'locations', route: 'locations', sql: 'SELECT id, name, NULL AS detail FROM locations' },
  { resource: 'kb', route: 'knowledge-base', sql: 'SELECT id, title AS name, NULL AS detail FROM kb_articles' },
  { resource: 'banking', route: 'banking', sql: 'SELECT id, name, NULL AS detail FROM bank_accounts' },
  { resource: 'team', route: 'team', sql: "SELECT id, coalesce(nullif(full_name, ''), email) AS name, CASE WHEN nullif(full_name, '') IS NOT NULL THEN email END AS detail FROM profiles" },
];

export async function searchRecords(
  db: Database.Database,
  term: string,
  canRead: (resource: string) => Promise<boolean>,
  offset = 0,
) {
  const permissions = new Map<string, boolean>();
  async function allowed(resource: string) {
    if (!permissions.has(resource)) permissions.set(resource, await canRead(resource));
    return permissions.get(resource)!;
  }
  const ranked: (SearchResult & { score: number })[] = [];
  function collect(rows: Iterable<Row>, route: string) {
    for (const row of rows) {
      let score = fuzzyScore(row.name || '', term);
      if (row.detail) {
        score = Math.max(score, fuzzyScore(row.detail, term));
        // Keep combined searches working for both "SKU · name" and "name SKU".
        if (!score) score = Math.max(fuzzyScore(`${row.name} ${row.detail}`, term),
          fuzzyScore(`${row.detail} · ${row.name}`, term));
      }
      if (score) ranked.push({ name: row.name, ...(row.detail ? { detail: row.detail } : {}),
        href: `/${route}/${encodeURIComponent(row.id)}`, score });
    }
  }
  for (const source of sources) {
    if (await allowed(source.resource)) collect(db.prepare(source.sql).iterate() as Iterable<Row>, source.route);
  }
  if (await allowed('invoices')) {
    // A related client name is neither searched nor returned without client access.
    const sql = await allowed('clients')
      ? 'SELECT i.id, i.invoice_number AS name, c.name AS detail FROM invoices i LEFT JOIN clients c ON c.id = i.client_id'
      : 'SELECT id, invoice_number AS name, NULL AS detail FROM invoices';
    collect(db.prepare(sql).iterate() as Iterable<Row>, 'invoices');
  }
  ranked.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name) || a.href.localeCompare(b.href));
  const page = ranked.slice(offset, offset + 50);
  return { results: page.map(({ score: _score, ...result }) => result), hasMore: ranked.length > offset + page.length };
}
