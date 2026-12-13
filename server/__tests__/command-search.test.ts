import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fuzzyScore, rankByName } from '../shared/fuzzyMatch.js';
import { searchRecords } from '../utils/commandSearch.js';

let db: Database.Database;
beforeEach(() => {
  db = new Database(':memory:');
  db.exec(`
    CREATE TABLE clients (id TEXT, name TEXT, trading_name TEXT);
    CREATE TABLE contacts (id TEXT, name TEXT, email TEXT);
    CREATE TABLE invoices (id TEXT, invoice_number TEXT, client_id TEXT);
    CREATE TABLE profiles (id TEXT, full_name TEXT, email TEXT);
    CREATE TABLE items (id TEXT, name TEXT, sku TEXT);
    INSERT INTO items VALUES ('item', 'Copper tubing', 'CT-100');
    INSERT INTO clients VALUES ('c1', 'Acme Plumbing', 'Acme Trade');
    INSERT INTO contacts VALUES ('p1', 'Alex Smith', 'contact@example.test');
    INSERT INTO profiles VALUES ('u1', 'Alex Smith', 'team@example.test');
    INSERT INTO invoices VALUES ('i1', 'INV-001', 'c1');
  `);
});
afterEach(() => db.close());

function search(term: string, resources: string[], offset = 0) {
  return searchRecords(db, term, async resource => resources.includes(resource), offset);
}

describe('command search', () => {
  it('ranks exact and contiguous matches above non-contiguous matches for pages and actions', () => {
    expect(fuzzyScore('Knowledge base', 'klb')).toBeGreaterThan(0);
    expect(fuzzyScore('Knowledge base', 'xyz')).toBe(0);
    expect(rankByName([{ name: 'New client' }, { name: 'Clients' }, { name: 'Client' }], 'client')
      .map(item => item.name)).toEqual(['Client', 'Clients', 'New client']);
    expect(rankByName([{ name: 'New client' }], 'ncl')).toHaveLength(1);
  });

  it('matches invoice client names, but only exposes or searches them with client permission', async () => {
    expect((await search('acmpl', ['clients', 'invoices'])).results)
      .toContainEqual({ name: 'INV-001', detail: 'Acme Plumbing', href: '/invoices/i1' });
    expect((await search('acmpl', ['invoices'])).results).toEqual([]);
    expect((await search('inv', ['invoices'])).results)
      .toEqual([{ name: 'INV-001', href: '/invoices/i1' }]);
    expect((await search('inv', ['clients'])).results).toEqual([]);
  });

  it('disambiguates contacts and team members without leaking inaccessible tables', async () => {
    expect((await search('alex', ['clients', 'team'])).results).toEqual(expect.arrayContaining([
      { name: 'Alex Smith', detail: 'contact@example.test', href: '/contacts/p1' },
      { name: 'Alex Smith', detail: 'team@example.test', href: '/team/u1' },
    ]));
    expect((await search('team@example', ['clients'])).results).toEqual([]);
  });

  it('searches beyond five records and expands ranked pages across the full set', async () => {
    const insert = db.prepare('INSERT INTO clients VALUES (?, ?, NULL)');
    for (let i = 0; i < 120; i++) insert.run(`extra${i}`, `Record ${String(i).padStart(3, '0')}`);
    const first = await search('record', ['clients']);
    const second = await search('record', ['clients'], 50);
    const third = await search('record', ['clients'], 100);
    expect(first.results).toHaveLength(50);
    expect(first.hasMore).toBe(true);
    expect(second.results).toHaveLength(50);
    expect(third.results).toHaveLength(20);
    expect(third.hasMore).toBe(false);
    expect(new Set([...first.results, ...second.results, ...third.results].map(row => row.href)).size).toBe(120);
  });

  it('treats SQL metacharacters in terms as text', async () => {
    expect((await search("' OR 1=1 --", ['clients', 'invoices'])).results).toEqual([]);
  });

  it('finds a record using either the original number-first label or its new name-first label', async () => {
    for (const term of ['CT-100 · Copper', 'Copper tubing CT-100']) {
      expect((await search(term, ['inventory'])).results).toEqual([
        { name: 'Copper tubing', detail: 'CT-100', href: '/inventory/item' },
      ]);
    }
  });
});
