import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createTestApp, login } from './helpers.js';
import { calculateProfitLoss } from '../utils/profitLoss.js';
import type { CashReceipt, ReportExpense, ReportPurchase } from '../utils/profitLoss.js';
import type { Express } from 'express';

const from = '2026-02-01';
const to = '2026-02-28';
const client = { name: 'Sample Client' };
const expenses: ReportExpense[] = [
  { date: from, purchase_id: null, category: 'Travel', amount: 15 },
  { date: from, purchase_id: 'paid-purchase', category: 'Purchase', amount: 26 },
  { date: '2026-03-01', purchase_id: null, category: 'Travel', amount: 99 },
];
const purchases: ReportPurchase[] = [
  { date: to, amount: 50, vendor_name: 'Sample Vendor' },
  { date: '2026-01-31', amount: 999, vendor_name: 'Other Period' },
];

describe('Profit & Loss calculations', () => {
  it('recognises accrual income and pre-tax bad debt by invoice issue date, and counts a purchase only once', () => {
    const base = { issue_date: from, subtotal: 100, total: 110, amount_paid: 0, clients: client };
    const data = calculateProfitLoss({
      basis: 'accrual',
      invoices: [
        { ...base, status: 'sent' },
        { ...base, status: 'written_off', amount_paid: 44 },
        { ...base, status: 'draft' },
        { ...base, status: 'void' },
        { ...base, status: 'paid', issue_date: '2026-01-31' },
      ],
    }, expenses, purchases, from, to);

    expect(data).toEqual({
      income: 200, badDebt: 60, expenses: 15, purchases: 50, netProfit: 75,
      clients: [{ name: 'Sample Client', amount: 200 }],
      categories: [{ name: 'Travel', amount: 15 }],
      vendors: [{ name: 'Sample Vendor', amount: 50 }],
    });
  });

  it('recognises dated cash receipts including overpayments, removes invoice tax, and ignores internal credits and bad debt', () => {
    const base = { method: 'bank_transfer', invoices: { subtotal: 100, total: 110, tax_total: 10, clients: client } };
    const payments: CashReceipt[] = [
      { ...base, invoice_id: 'prior-invoice', date: '2026-01-31', amount: 44 },
      { ...base, invoice_id: 'prior-invoice', date: from, amount: 44 },
      { ...base, invoice_id: 'prior-invoice', date: to, amount: 44, method: null },
      { ...base, invoice_id: 'credit-only', date: from, amount: 22, method: 'credit' },
      { ...base, invoice_id: 'later-receipt', date: '2026-03-01', amount: 110 },
    ];
    const data = calculateProfitLoss({ basis: 'cash', payments }, expenses, purchases, from, to);

    expect(data).toMatchObject({
      income: 82, badDebt: 0, expenses: 15, purchases: 50, netProfit: 17,
      clients: [{ name: 'Sample Client', amount: 82 }],
    });
  });

  it('allocates receipt tax pennies across periods and fails if invoice details are missing', () => {
    const invoice = { subtotal: 0.02, total: 0.03, tax_total: 0.01 };
    const payments = ['2026-01-31', '2026-02-01', '2026-03-01'].map(date => ({
      invoice_id: 'small', amount: 0.01, method: 'cash', date, invoices: invoice,
    }));
    const run = (items: CashReceipt[], start: string, end: string) =>
      calculateProfitLoss({ basis: 'cash', payments: items }, [], [], start, end);

    expect(run(payments, from, to).income).toBe(0);
    expect(run(payments, '2026-01-01', to).income).toBe(0.01);
    expect(run(payments, '2026-01-01', '2026-03-31').income).toBe(0.02);
    expect(() => run([{ ...payments[1], invoices: null }], from, to)).toThrow('Could not load invoice details');
  });
});

describe('profitability report data', () => {
  let app: Express;
  let token: string;
  let limitedToken: string;

  beforeAll(async () => {
    app = await createTestApp({ setupOwner: false });
    token = await login(app);
    const { getDatabase } = await import('../db/database.js');
    const { generateToken } = await import('../middleware/auth.js');
    const db = getDatabase();
    db.exec(`
      INSERT INTO clients(id,name) VALUES ('report-client','Sample Client');
      INSERT INTO jobs(id,job_number,name,status,client_id) VALUES
        ('report-job','REPORT-1','Report Job','complete','report-client'),
        ('other-job','REPORT-2','Other Job','active','report-client');
      INSERT INTO profiles(id,email,hourly_rate) VALUES ('priced','staff@example.test',20),('unpriced','other@example.test',NULL);
      INSERT INTO timesheets(id,job_id,user_id,date,hours) VALUES
        ('time1','report-job','priced','2026-02-01',2),
        ('time2','report-job','unpriced','2026-02-01',1);
      INSERT INTO items(id,sku,name) VALUES ('report-item','REPORT-MATERIAL','Sample Material');
      INSERT INTO inventory_movements(id,item_id,job_id,movement_type,quantity,unit_cost) VALUES
        ('used','report-item','report-job','consume',-3,5);
      INSERT INTO expenses(id,job_id,date,amount,description,category) VALUES
        ('manual','report-job','2026-02-01',15,'Unrelated expense','Purchase');
      INSERT INTO invoices(id,invoice_number,client_id,job_id,issue_date,due_date,status,subtotal,tax_total,total,amount_paid) VALUES
        ('report-sale','REPORT-I1','report-client','report-job','2026-01-01','2026-02-01','written_off',200,20,220,110),
        ('excluded-draft','REPORT-I2','report-client','report-job','2026-01-01','2026-02-01','draft',100,0,100,0);
      INSERT INTO payments(id,invoice_id,date,amount,method) VALUES
        ('report-receipt','report-sale','2026-02-01',110,'cash');
      INSERT INTO purchases(id,date,description,amount,tax_amount,total) VALUES
        ('legacy-purchase','2026-02-01','Legacy allocation with no expense',20,2,22);
      INSERT INTO purchase_allocations(id,purchase_id,allocation_type,job_id,amount) VALUES
        ('legacy-allocation','legacy-purchase','job_expense','report-job',22);
      INSERT INTO roles(id,name) VALUES ('report-role','Job Report');
      INSERT INTO profiles(id,email) VALUES ('report-reader','reader@example.test');
      INSERT INTO user_roles(id,user_id,role_id) VALUES ('report-member','report-reader','report-role');
      INSERT INTO role_permissions(id,role_id,resource_id,permission)
        SELECT 'report-'||id,'report-role',id,'read' FROM resources WHERE name IN
          ('reports','jobs','invoices','expenses','inventory');
    `);
    limitedToken = generateToken({ id: 'report-reader', email: 'reader@example.test', full_name: null });

    await request(app).post('/api/functions/workspace/purchase').set('Authorization', `Bearer ${token}`).send({
      date: from, description: 'Sample split purchase', total: 110, tax_amount: 10,
      allocations: [
        { type: 'job_expense', job_id: 'report-job', amount: 33 },
        { type: 'general', amount: 22 },
        { type: 'job_expense', job_id: 'report-job', amount: 11 },
        { type: 'job_expense', job_id: 'other-job', amount: 44 },
      ],
    }).expect(200);
  });

  function report(authToken: string) {
    return request(app).post('/api/functions/workspace/profitability')
      .set('Authorization', `Bearer ${authToken}`).send({ id: 'report-job' }).expect(200);
  }

  it('reports one job with client, status and separate purchase allocations alongside the detailed costs', async () => {
    const { body } = await report(token);
    expect(body).toEqual([{
      id: 'report-job', job_number: 'REPORT-1', name: 'Report Job', client_name: 'Sample Client', status: 'complete',
      income: 200, bad_debt: 100, labour: 40, uncosted_hours: 1, expenses: 15, purchases: 60, materials: 15, profit: -30,
    }]);
    const job = await request(app).post('/api/functions/workspace/job')
      .set('Authorization', `Bearer ${token}`).send({ id: 'report-job' }).expect(200);
    expect(job.body.margin).toEqual(body[0]);
  });

  it('redacts clients and purchase-only data while still counting visible job expenses', async () => {
    const { body } = await report(limitedToken);
    expect(body[0]).toMatchObject({ client_name: null, status: 'complete', purchases: null, expenses: 55, profit: -10 });
    await request(app).get('/api/payments').set('Authorization', `Bearer ${limitedToken}`).expect(403);
  });

  function profitLoss(bearer: string, values: object) {
    return request(app).post('/api/functions/workspace/profit-loss')
      .set('Authorization', `Bearer ${bearer}`).send({ from, to, ...values });
  }

  it('distinguishes invoice and receipt dates and excludes linked expenses on both bases', async () => {
    const cash = await profitLoss(token, { basis: 'cash' }).expect(200);
    expect(cash.body).toMatchObject({
      income: 100, badDebt: 0, clients: [{ name: 'Sample Client', amount: 100 }],
      expenses: 15, purchases: 120, netProfit: -35,
    });
    const accrual = await profitLoss(token, {}).expect(200);
    expect(accrual.body).toMatchObject({ income: 0, expenses: 15, purchases: 120, netProfit: -135 });
    await profitLoss(token, { from: '2026-03-01' }).expect(400);
  });

  it('requires purchase access for P&L and additional payment access for cash, and redacts client names', async () => {
    await profitLoss(limitedToken, {}).expect(403);
    const { getDatabase } = await import('../db/database.js');
    const db = getDatabase();
    db.exec(`INSERT INTO role_permissions(id,role_id,resource_id,permission)
      VALUES ('report-purchases','report-role','res-purchases','read')`);
    try {
      const accrual = await profitLoss(limitedToken, { from: '2026-01-01' }).expect(200);
      expect(accrual.body.clients).toEqual([{ name: 'Unknown', amount: 200 }]);
      await profitLoss(limitedToken, { basis: 'cash' }).expect(403);
    } finally {
      db.exec("DELETE FROM role_permissions WHERE id='report-purchases'");
    }
  });
});
