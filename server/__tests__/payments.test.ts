import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { markSent, saveDraft } from './billingFixtures.js';
import { createTestApp, login } from './helpers.js';
import type { Express } from 'express';
import type { getDatabase } from '../db/database.js';

let app: Express;
let token: string;
let db: ReturnType<typeof getDatabase>;

beforeAll(async () => {
  app = await createTestApp({setupOwner:false});
  token = await login(app);
  db = (await import('../db/database.js')).getDatabase();
});

function workspace(action: string, body: object = {}, bearer = token) {
  return request(app).post(`/api/functions/workspace/${action}`)
    .set('Authorization', `Bearer ${bearer}`).send(body);
}

async function openInvoice(clientId: string, number: string) {
  const { body } = await saveDraft(app, token, {client_id:clientId, invoice_number:number}).expect(200);
  await markSent(app, token, body.id);
  return body.id as string;
}

function receive(invoiceId: string, amount: number, credit: number, bank?: string) {
  return workspace('receive', {
    invoice_id:invoiceId, amount, credit, bank, date:'2026-07-10',
    method:'bank_transfer', reference:'Test receipt', notes:'',
  });
}

function invoiceState(id: string) {
  return db.prepare('SELECT amount_paid, status FROM invoices WHERE id=?').get(id);
}

describe('payments', () => {
  it('records credit-only and mixed receipts without depositing internal credit', async () => {
    db.prepare('INSERT INTO clients(id,name) VALUES (?,?)').run('receipt-client','Receipt client');
    db.prepare('INSERT INTO bank_accounts(id,name,current_balance) VALUES (?,?,?)').run('receipt-bank','Receipts',50);
    const source = await openInvoice('receipt-client','RECEIPT-1');
    const covered = await openInvoice('receipt-client','RECEIPT-2');
    const mixed = await openInvoice('receipt-client','RECEIPT-3');
    const before = (await workspace('payment-summary').expect(200)).body.income;

    await receive(source, 225, 0, 'receipt-bank').expect(200);
    const options = await workspace('receipt-options', { invoiceId: covered }).expect(200);
    expect(options.body).toEqual({
      invoices: [{ id: covered, invoice_number: 'RECEIPT-2', client: 'Receipt client', due: 100, available: 125 }],
      banks: [{ id: 'receipt-bank', name: 'Receipts' }],
    });
    await receive(covered, 0, 125).expect(409);
    await receive(covered, 0, 100).expect(200);
    expect(invoiceState(source)).toEqual({amount_paid:125,status:'paid'});
    expect(invoiceState(covered)).toEqual({amount_paid:100,status:'paid'});

    await receive(mixed, 75, 25, 'receipt-bank').expect(200);
    expect(invoiceState(source)).toEqual({amount_paid:100,status:'paid'});
    expect(invoiceState(mixed)).toEqual({amount_paid:100,status:'paid'});
    const receipts = db.prepare('SELECT method, amount, bank_account_id FROM payments WHERE invoice_id IN (?,?)')
      .all(covered,mixed);
    expect(receipts).toHaveLength(3);
    expect(receipts).toEqual(expect.arrayContaining([
      {method:'credit',amount:100,bank_account_id:null},
      {method:'credit',amount:25,bank_account_id:null},
      {method:'bank_transfer',amount:75,bank_account_id:'receipt-bank'},
    ]));
    expect(db.prepare('SELECT current_balance FROM bank_accounts WHERE id=?').pluck().get('receipt-bank')).toBe(350);
    expect((await workspace('payment-summary').expect(200)).body.income).toEqual({
      total:before.total + 300, count:before.count + 2,
    });
  });

  it('rolls back a stale credit request or an invalid deposit and accepts an explicit credit opt-out', async () => {
    db.prepare('INSERT INTO clients(id,name) VALUES (?,?)').run('rollback-client','Rollback client');
    const source = await openInvoice('rollback-client','ROLLBACK-1');
    const target = await openInvoice('rollback-client','ROLLBACK-2');
    await receive(source, 120, 0).expect(200);

    await receive(target, 60, 40).expect(409);
    db.prepare('INSERT INTO bank_accounts(id,name,is_active) VALUES (?,?,0)').run('archived-bank','Archived');
    await receive(target, 80, 20, 'archived-bank').expect(409);
    expect(invoiceState(source)).toEqual({amount_paid:120,status:'paid'});
    expect(invoiceState(target)).toEqual({amount_paid:0,status:'sent'});
    expect(db.prepare('SELECT count(*) FROM payments WHERE invoice_id=?').pluck().get(target)).toBe(0);

    await receive(target, 80, 0).expect(200);
    expect(invoiceState(source)).toEqual({amount_paid:120,status:'paid'});
    expect(invoiceState(target)).toEqual({amount_paid:80,status:'partially_paid'});
  });

  it('withholds client and bank details and rejects a receipt if the open balance changed in another tab', async () => {
    db.exec(`
      INSERT INTO clients(id,name) VALUES ('stale-client','Private client');
      INSERT INTO profiles(id,email) VALUES ('clerk','clerk@example.org');
      INSERT INTO roles(id,name) VALUES ('clerk-role','Clerk');
      INSERT INTO user_roles(id,user_id,role_id) VALUES ('clerk-access','clerk','clerk-role');
      INSERT INTO role_permissions(id,role_id,resource_id,permission)
        SELECT 'clerk-'||id,'clerk-role',id,'write' FROM resources WHERE name IN ('payments','invoices');
    `);
    const { generateToken } = await import('../middleware/auth.js');
    const clerk = generateToken({ id:'clerk', email:'clerk@example.org', full_name:null });
    const id = await openInvoice('stale-client', 'STALE-1');
    const options = await workspace('receipt-options', {}, clerk).expect(200);
    expect(options.body.banks).toEqual([]);
    expect(options.body.invoices).toContainEqual({ id, invoice_number:'STALE-1', client:null, due:100, available:0 });
    await receive(id, 45, 0).expect(200);
    await workspace('receive', {
      invoice_id:id, amount:100, expectedDue:100, credit:0, date:'2026-07-10', method:'cash', reference:'', notes:'',
    }, clerk).expect(409);
    expect(invoiceState(id)).toEqual({ amount_paid:45, status:'partially_paid' });
  });

  it('summarises all records independently of list filters and withholds restricted totals and net', async () => {
    db.prepare('INSERT INTO clients(id,name) VALUES (?,?)').run('summary-client','Summary client');
    const invoice = await openInvoice('summary-client','SUMMARY-1');
    const before = (await workspace('payment-summary').expect(200)).body;
    const addPayment = db.prepare("INSERT INTO payments(id,invoice_id,date,amount,method) VALUES (?,?,'2026-07-10',?,?)");
    const addPurchase = db.prepare("INSERT INTO purchases(id,description,amount,tax_amount,total) VALUES (?,'Summary purchase',10,1,11)");
    for (let i=0; i<26; i++) {
      addPayment.run(`summary-cash-${i}`, invoice, 10, i === 0 ? null : 'cash');
      addPurchase.run(`summary-purchase-${i}`);
    }
    addPayment.run('summary-credit', invoice, 25, 'credit');
    const list = await workspace('list', {resource:'payments',search:'SUMMARY-1',limit:25}).expect(200);
    expect(list.body.rows).toHaveLength(25);
    expect(list.body.total).toBe(27);

    const expected = {
      income:{total:before.income.total + 260,count:before.income.count + 26},
      expenses:{total:before.expenses.total + 286,count:before.expenses.count + 26},
      net:before.net - 26,
    };
    expect((await workspace('payment-summary', {search:'missing',limit:1,offset:25}).expect(200)).body).toEqual(expected);

    const { generateToken } = await import('../middleware/auth.js');
    const reader = {id:'summary-reader',email:'summary@example.com',full_name:null};
    db.prepare('INSERT INTO profiles(id,email) VALUES (?,?)').run(reader.id,reader.email);
    db.exec(`
      INSERT INTO roles(id,name) VALUES ('summary-role','Summary reader');
      INSERT INTO user_roles(id,user_id,role_id) VALUES ('summary-reader-role','summary-reader','summary-role');
      INSERT INTO role_permissions(id,role_id,resource_id,permission)
        VALUES ('summary-reader-permission','summary-role','res-payments','read');
    `);
    const readerToken = generateToken(reader);
    await workspace('receipt-options', {}, readerToken).expect(403);
    expect((await workspace('payment-summary', {}, readerToken).expect(200)).body)
      .toEqual({income:expected.income,expenses:null,net:null});

    db.prepare("UPDATE role_permissions SET resource_id='res-purchases' WHERE id='summary-reader-permission'").run();
    expect((await workspace('payment-summary', {}, readerToken).expect(200)).body)
      .toEqual({income:null,expenses:expected.expenses,net:null});

    db.prepare("DELETE FROM role_permissions WHERE id='summary-reader-permission'").run();
    await workspace('payment-summary', {}, readerToken).expect(403);
    await request(app).post('/api/functions/workspace/payment-summary').expect(401);
  });
});
