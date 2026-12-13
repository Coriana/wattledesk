import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import express from 'express';
import { chromium } from 'playwright-core';
import request from 'supertest';
import { createTestApp, login, SEEDED_ADMIN_EMAIL, SEEDED_ADMIN_PASSWORD } from '../server/__tests__/helpers.ts';
import { markSent, saveDraft } from '../server/__tests__/billingFixtures.ts';

let app, db, server, browser, origin, token, tempDir;

before(async () => {
  process.env.SMTP_HOST = '';
  process.env.CORS_ORIGIN = '*';
  app = await createTestApp({ setupOwner: false });
  tempDir = dirname(process.env.DATABASE_PATH);
  token = await login(app);
  db = (await import('../server/db/database.ts')).getDatabase();
  db.exec(`
    UPDATE company_settings SET currency='GBP', currency_locale='en-GB', setup_completed=1;
    INSERT INTO clients(id,name) VALUES ('atlas','Atlas Marine');
    INSERT INTO jobs(id,job_number,client_id,name,status) VALUES ('pier','J-01','atlas','Pier repairs','active');
    INSERT INTO bank_accounts(id,name) VALUES ('bank','Trading account');
    INSERT INTO items(id,sku,name,current_stock,reorder_level) VALUES ('rope','ROP','Rope',1,5);
    INSERT INTO issues(id,title,status,severity) VALUES ('leak','Cabin leak','open','high');
  `);
  app.use(express.static('dist', { redirect: false }));
  app.get('/{*path}', (_req, res) => res.sendFile(resolve('dist/index.html')));
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : { channel: 'chrome' });
});

after(async () => {
  await browser?.close();
  server?.close();
  db?.close();
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
});

async function openPage(t, path, { mobile = false, session = token } = {}) {
  const page = await browser.newPage({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 960 },
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: 'auth_token', value: session }] }] },
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(30_000);
  // A misconfigured build must never run these workflows against a real API.
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  await page.goto(origin + path);
  return page;
}

const button = (page, name) => page.getByRole('button', { name, exact: true });
const checkbox = (page, name) => page.getByRole('checkbox', { name: `Select ${name}`, exact: true });
async function download(page, name) {
  const [file] = await Promise.all([page.waitForEvent('download'), button(page, name).click()]);
  return readFile(await file.path());
}
async function invoice(number) {
  const { body } = await saveDraft(app, token, { client_id: 'atlas', job_id: 'pier', invoice_number: number }).expect(200);
  return body.id;
}

test('setup recalculates local tax and bank CSV previews retain currency and signs', async t => {
  db.exec('UPDATE company_settings SET setup_completed=0');
  t.after(() => db.exec('UPDATE company_settings SET setup_completed=1'));
  const page = await openPage(t, '/');
  const dialog = page.getByRole('dialog');
  await dialog.locator('#name').fill('Harbour Services');
  await dialog.getByLabel('Currency').fill('EUR');
  await button(dialog, 'Continue').click();
  await dialog.locator('#taxRate').fill('19');
  await dialog.getByText(/119,00\s*€/).waitFor();
  await page.goto(origin + '/banking/bank');
  await button(page, 'Import CSV').click();
  await dialog.getByLabel('Statement CSV').setInputFiles({
    name: 'bank.csv', mimeType: 'text/csv',
    buffer: Buffer.from('Date,Description,Amount,Balance\n01/07/2026,Workshop,-12.34,87.66\n'),
  });
  await dialog.getByRole('combobox', { name: 'Balance column' }).click();
  await page.getByRole('option', { name: 'Column 4: Balance' }).click();
  await button(dialog, 'Continue to Preview').click();
  await dialog.getByText('-£12.34', { exact: true }).waitFor();
  await dialog.getByText('£87.66', { exact: true }).waitFor();
});

test('cross-page invoices: page toggles, mobile, CSV, combined PDF, status, email and filter reset', async t => {
  const ids = [];
  for (let n = 1; n <= 26; n++) ids.push(await invoice(`BULK-${String(n).padStart(3, '0')}`));
  const page = await openPage(t, '/invoices?q=BULK-&sort=invoice_number');
  await checkbox(page, 'BULK-001').click();
  await button(page, 'Next page').click();
  await checkbox(page, 'BULK-026').waitFor();
  assert.equal(await checkbox(page, 'page').isChecked(), false);
  await checkbox(page, 'page').click();
  await page.getByText('2 selected · 1 on other pages').waitFor();
  await checkbox(page, 'page').click();
  await page.getByText('1 selected · 1 on other pages').waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await checkbox(page, 'page').click();
  await button(page, 'Previous page').click();
  await checkbox(page, 'BULK-001').waitFor();
  assert.equal(await checkbox(page, 'BULK-001').isChecked(), true);
  assert.equal(await checkbox(page, 'page').getAttribute('aria-checked'), 'mixed');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  const csv = (await download(page, 'CSV')).toString();
  assert.deepEqual(csv.match(/BULK-\d+/g), ['BULK-001', 'BULK-026']);
  const [pdfRequest, pdf] = await Promise.all([
    page.waitForRequest('**/generate-invoices-pdf'), download(page, 'Download PDF'),
  ]);
  assert.deepEqual(pdfRequest.postDataJSON().invoiceIds, [ids[0], ids[25]]);
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  await button(page, 'Mark drafts sent').click();
  await button(page, 'Outstanding (2)').waitFor();
  await checkbox(page, 'BULK-001').click();
  await button(page, 'Next page').click();
  await checkbox(page, 'BULK-026').click();
  await button(page, 'Email (2)').click();
  await page.getByRole('alertdialog').getByText('Email 2 invoices?').waitFor();
  await button(page, 'Cancel').click();
  await button(page, 'Draft (24)').click();
  await checkbox(page, 'BULK-002').waitFor();
  assert.equal(await button(page, 'Deselect all').count(), 0);
});

test('Today previews, activity type and fuzzy invoice search by client on mobile', async t => {
  const id = await invoice('SEARCH-01');
  await markSent(app, token, id);
  const page = await openPage(t, '/', { mobile: true });
  await page.getByRole('heading', { name: 'Top jobs by revenue' }).waitFor();
  await page.getByRole('tab', { name: /Issues/ }).click();
  await page.getByRole('link', { name: /Cabin leak/ }).waitFor();
  await page.getByRole('tab', { name: /Low stock/ }).click();
  await page.getByRole('link', { name: /Rope/ }).waitFor();
  const [response] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/workspace/today') && r.request().postDataJSON().activityType === 'invoices'),
    page.getByLabel('Filter activity by record type').selectOption('invoices'),
  ]);
  const { activity } = await response.json();
  assert.ok(activity.length && activity.every(row => row.entity_type === 'invoices'));
  await page.locator('section[aria-busy="false"]').getByText(/· Invoices$/).first().waitFor();
  await page.getByRole('link', { name: /Rope/ }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await button(page, 'Search').click();
  await page.getByPlaceholder(/Search records/).fill('atlsmrn');
  await page.getByRole('option', { name: /SEARCH-01.*Atlas Marine/ }).click();
  await page.waitForURL(origin + '/invoices/' + id);
});

test('suggested credit is adjustable and cash reports exclude transfers', async t => {
  const source = await invoice('CREDIT-1');
  const target = await invoice('CREDIT-2');
  await markSent(app, token, source);
  await markSent(app, token, target);
  await request(app).post('/api/functions/workspace/receive').set('Authorization', `Bearer ${token}`)
    .send({ invoice_id: source, amount: 125, credit: 0, date: '2026-07-10', method: 'cash', reference: '', notes: '' }).expect(200);
  const page = await openPage(t, '/invoices/' + target);
  await button(page, 'Record payment').click();
  const dialog = page.getByRole('dialog');
  const credit = dialog.getByLabel('Credit to apply');
  const received = dialog.getByLabel('Amount received');
  assert.equal(Number(await credit.inputValue()), 25);
  assert.equal(Number(await received.inputValue()), 75);
  await credit.fill('0');
  assert.equal(Number(await received.inputValue()), 100);
  await credit.fill('25');
  await dialog.getByLabel('Payment date').fill('2026-07-10');
  await button(dialog, 'Record £75.00 received').click();
  await page.getByText('Client credit applied', { exact: true }).waitFor();
  await page.goto(origin + '/payments');
  const summary = page.getByRole('region', { name: 'All-time payment summary' });
  await summary.getByText('2 cash receipts · All time').waitFor();
  assert.equal(await summary.getByText('£200.00', { exact: true }).count(), 2);
  await page.goto(origin + '/reports?report=pl&from=2026-07-10&to=2026-07-10');
  assert.equal(await page.getByLabel('Basis', { exact: true }).inputValue(), 'accrual');
  await page.getByLabel('Basis', { exact: true }).selectOption('cash');
  await page.getByText('Income received', { exact: true }).waitFor();
  assert.match((await download(page, 'Export CSV')).toString(), /Summary,Income received,200,Cash received,2026-07-10,2026-07-10/);
  await button(page, 'Bookmark').click();
  await page.goto(origin + '/reports');
  await page.getByRole('link', { name: /Profit & Loss · Cash received/ }).click();
  assert.equal(await page.getByLabel('Basis', { exact: true }).inputValue(), 'cash');
  await page.goto(origin + '/reports?report=jobpl');
  const jobs = (await download(page, 'Export CSV')).toString();
  assert.match(jobs, /Client,Status,.*Expenses,Purchases,Materials/);
  assert.match(jobs, /J-01,Pier repairs,Atlas Marine,active/);
  const jobReport = page.getByRole('table', { name: 'Profitability by job' });
  await page.setViewportSize({ width: 390, height: 844 });
  await jobReport.locator('tbody').getByText('Margin', { exact: true }).waitFor();
  assert.ok(await jobReport.evaluate(table => table.scrollWidth <= table.parentElement.clientWidth));
});

test('an open mobile receipt survives another payment and rejects the old balance', async t => {
  const id = await invoice('TABS-01');
  await markSent(app, token, id);
  const page = await openPage(t, '/invoices/' + id, { mobile: true });
  await button(page, 'Record payment').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Reference').fill('Payment in progress');
  await request(app).post('/api/functions/workspace/receive').set('Authorization', `Bearer ${token}`)
    .send({ invoice_id: id, amount: 40, credit: 0, date: '2026-07-20', method: 'cash', reference: 'Other tab', notes: '' }).expect(200);
  await page.clock.setFixedTime(new Date(Date.now() + 31_000));
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
  await page.locator('main').getByText('Other tab', { exact: true }).waitFor({ state: 'attached' });
  assert.equal(await dialog.getByLabel('Reference').inputValue(), 'Payment in progress');
  const submit = button(dialog, 'Record £100.00 received');
  assert.ok(await submit.evaluate(el => el.getBoundingClientRect().bottom <= window.innerHeight));
  await submit.click();
  await dialog.getByRole('alert').filter({ hasText: /Another payment changed the balance/ }).waitFor();
  assert.equal(db.prepare('SELECT amount_paid FROM invoices WHERE id=?').pluck().get(id), 40);
  await button(dialog, 'Close').click();
  await button(page, 'Record payment').click();
  assert.equal(Number(await dialog.getByLabel('Amount received').inputValue()), 60);
});

test('a purchases-only role can open Payments without income or net figures', async t => {
  db.exec(`
    INSERT INTO profiles(id,email) VALUES ('buyer','buyer@example.org');
    INSERT INTO roles(id,name) VALUES ('buyer-role','Buyer');
    INSERT INTO user_roles(id,user_id,role_id) VALUES ('buyer-access','buyer','buyer-role');
    INSERT INTO role_permissions(id,role_id,resource_id,permission) VALUES ('buyer-read','buyer-role','res-purchases','read');
  `);
  const { generateToken } = await import('../server/middleware/auth.ts');
  const session = generateToken({ id: 'buyer', email: 'buyer@example.org', full_name: 'Buyer' });
  const page = await openPage(t, '/payments', { session });
  await page.getByText('Expenses', { exact: true }).waitFor();
  await page.getByRole('tab', { name: 'Sent & purchases' }).waitFor();
  assert.equal(await page.getByText(/^(Income|Net)$/).count(), 0);
  assert.equal(await button(page, 'Pay vendor').count(), 0);
});

test('Pay vendor refreshes the ledger and its cached report with the pre-tax amount', async t => {
  const page = await openPage(t, '/reports?report=pl&from=2026-11-03&to=2026-11-03');
  await page.getByText('No purchases recorded').waitFor();
  const nav = page.locator('aside');
  await nav.getByRole('link', { name: 'Payments', exact: true }).click();
  await button(page, 'Pay vendor').first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Date', { exact: false }).fill('2026-11-03');
  await dialog.getByLabel('Unlisted vendor').fill('Harbour Supplies');
  await dialog.getByLabel('Description').fill('Replacement gasket');
  await dialog.locator('#purchase-total').fill('55');
  await button(dialog, 'Record payment').click();
  await page.getByRole('button', { name: 'Replacement gasket', exact: true }).waitFor();
  const summary = page.getByRole('region', { name: 'All-time payment summary' });
  await summary.getByText('£55.00', { exact: true }).waitFor();
  await page.goBack();
  await page.waitForURL(/\/payments/);
  await page.goBack();
  await page.waitForURL(/\/reports\?report=pl/);
  await page.getByRole('row', { name: /Harbour Supplies.*£50.00/ }).waitFor();
});

test('bulk issues respect the 100-record limit and update only the chosen pages', async t => {
  const add = db.prepare("INSERT INTO issues(id,title,status,severity) VALUES (?,?,'open','low')");
  for (let i = 0; i < 101; i++) add.run(`inspect-${i}`, `Inspection ${String(i).padStart(3, '0')}`);
  const page = await openPage(t, '/issues?q=Inspection&sort=title');
  for (let i = 0; i < 100; i += 25) {
    await checkbox(page, `Inspection ${String(i).padStart(3, '0')}`).waitFor();
    await checkbox(page, 'page').click();
    await button(page, 'Next page').click();
  }
  await checkbox(page, 'Inspection 100').click();
  await page.getByText('Select up to 100 issues at a time', { exact: true }).waitFor();
  assert.equal(await checkbox(page, 'Inspection 100').isChecked(), false);
  await button(page, 'Resolve').click();
  await page.getByText('Issues updated', { exact: true }).waitFor();
  assert.equal(db.prepare("SELECT count(*) FROM issues WHERE status='resolved' AND title LIKE 'Inspection %'").pluck().get(), 100);
  assert.equal(db.prepare("SELECT status FROM issues WHERE id='inspect-100'").pluck().get(), 'open');
});

test('returning to a stale tab refreshes the list without losing its selection', async t => {
  const page = await openPage(t, '/clients');
  await checkbox(page, 'Atlas Marine').click();
  db.prepare("INSERT INTO clients(id,name) VALUES ('new-client','New client from another tab')").run();
  await page.clock.setFixedTime(new Date(Date.now() + 31_000));
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
  await page.getByRole('link', { name: 'New client from another tab' }).waitFor();
  assert.equal(await checkbox(page, 'Atlas Marine').isChecked(), true);
});

test('401 during API key creation returns to the same view after sign-in', async t => {
  const path = '/api-keys?tab=keys';
  const page = await openPage(t, path);
  await button(page, 'Create API Key').click();
  await page.locator('#keyName').fill('Expired session');
  await page.route('**/api/auth/api-keys', route => route.fulfill({ status: 401, json: { error: 'Expired' } }), { times: 1 });
  await button(page, 'Create Key').click();
  await page.waitForURL(origin + '/login');
  assert.equal(await page.evaluate(() => localStorage.getItem('auth_token')), null);
  await page.locator('#email').fill(SEEDED_ADMIN_EMAIL);
  await page.locator('#password').fill(SEEDED_ADMIN_PASSWORD);
  await button(page, 'Sign in').click();
  await page.waitForURL(origin + path);
  await button(page, 'Create API Key').waitFor();
});
