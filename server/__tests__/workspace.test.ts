import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createTestApp, login } from './helpers.js';
import { markSent, saveDraft } from './billingFixtures.js';
import type { Express } from 'express';

let app: Express;
let token: string;

beforeAll(async () => {
  app = await createTestApp();
  token = await login(app);
});

function auth(req: request.Test) {
  return req.set('Authorization', `Bearer ${token}`);
}

function workspace(action: string, body: object) {
  return auth(request(app).post(`/api/functions/workspace/${action}`)).send(body).expect(200);
}

describe('workspace integration', () => {
  it('uses the current primary contact rather than the archived client contact for lists and billing', async () => {
    const { body: client } = await auth(request(app).post('/api/clients')).send({ name: 'Sample Works' }).expect(201);
    const { getDatabase } = await import('../db/database.js');
    getDatabase().prepare(`INSERT INTO client_contacts (id,client_id,name,email,is_primary)
      VALUES ('legacy-person',?,'Former contact','old@example.org',1)`).run(client.id);
    const { body: person } = await auth(request(app).post('/api/contacts'))
      .send({ name: 'Current contact', email: 'current@example.org' }).expect(201);
    const { body: affiliation } = await auth(request(app).post('/api/contact_affiliations'))
      .send({ contact_id: person.id, client_id: client.id, start_date: '2026-01-01', is_primary: true }).expect(201);

    const list = await workspace('list', { resource: 'clients', search: 'Sample Works' });
    expect(list.body.rows[0]).toMatchObject({ contact: person.name, email: person.email });
    const draft = await workspace('invoice', { id: 'new' });
    expect(draft.body.clients).toContainEqual(expect.objectContaining({ id: client.id, email: person.email }));

    await auth(request(app).patch(`/api/contact_affiliations/${affiliation.id}`))
      .send({ end_date: '2026-02-01' }).expect(200);
    const updated = await workspace('invoice', { id: 'new' });
    expect(updated.body.clients).toContainEqual(expect.objectContaining({ id: client.id, email: null }));
  });

  it('previews without reserving and skips job numbers that were entered manually', async () => {
    const preview = await workspace('job', { id: 'new' });
    const number = preview.body.number;
    expect(number).toBe('JOB-00001');
    expect((await workspace('job', { id: 'new' })).body.number).toBe(number);
    await auth(request(app).post('/api/jobs')).send({ name: 'Imported job', job_number: number }).expect(201);
    const allocated = await auth(request(app).post('/api/functions/allocate-job-number')).send({}).expect(200);
    expect(allocated.body.job_number).toBe('JOB-00002');
    expect((await workspace('job', { id: 'new' })).body.number).toBe('JOB-00003');
  });

  it('keeps invoice status counts across pages, respects the search, and rejects direct ledger edits', async () => {
    const { body: client } = await auth(request(app).post('/api/clients')).send({ name: 'Ledger Example' }).expect(201);
    const draft = (number: string) => saveDraft(app, token, { client_id: client.id, invoice_number: number }).expect(200);
    await draft('LEDGER-1');
    await draft('LEDGER-2');
    const sent = await draft('LEDGER-3');
    await markSent(app, token, sent.body.id);
    await draft('UNRELATED-1');
    await auth(request(app).patch(`/api/invoices/${sent.body.id}`)).send({ status: 'paid' }).expect(403);
    const { body } = await workspace('list', {
      resource: 'invoices', search: 'LEDGER-', filters: { status: 'draft' }, limit: 1, offset: 1,
    });
    expect(body.rows).toHaveLength(1);
    expect(body.total).toBe(2);
    expect(body.statusCounts.draft).toBe(2);
    expect(Object.values<number>(body.statusCounts).reduce((sum, n) => sum + n, 0)).toBe(3);
  });
});
