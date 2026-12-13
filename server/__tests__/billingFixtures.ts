import request from 'supertest';
import type { Express } from 'express';

interface DraftFixture {
  invoice_number: string;
  client_id: string;
  job_id?: string;
  notes?: string;
  lines?: { description: string; quantity: number; unit_price: number; tax_rate: number }[];
}

// The ledger is written through the same transactional endpoints as the editor.
// Use explicit numbers so these fixtures also work with non-default prefixes.
export function saveDraft(app: Express, token: string, draft: DraftFixture) {
  return request(app).post('/api/functions/workspace/save-invoice')
    .set('Authorization', `Bearer ${token}`)
    .send({
      issue_date: '2026-07-01', due_date: '2026-08-01',
      lines: [{ description: 'Service', quantity: 1, unit_price: 100, tax_rate: 0 }],
      ...draft,
    });
}

export function markSent(app: Express, token: string, id: string) {
  return request(app).post('/api/functions/workspace/invoice-status')
    .set('Authorization', `Bearer ${token}`).send({ id, action: 'sent' }).expect(200);
}
