import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createTestApp, login } from './helpers.js';
import type { Express } from 'express';

let app: Express;
let owner: string;
let restricted: string;

beforeAll(async () => {
  app = await createTestApp({ setupOwner: false });
  owner = await login(app);
  const { getDatabase } = await import('../db/database.js');
  const db = getDatabase();
  db.prepare("INSERT INTO clients(id,name) VALUES ('today-client','Private client')").run();
  for (let n = 0; n < 8; n++) {
    db.prepare("INSERT INTO jobs(id,job_number,name,status,client_id) VALUES (?,?,?,'active','today-client')").run(`job${n}`, `J${n}`, `Job ${n}`);
    db.prepare("INSERT INTO invoices(id,invoice_number,client_id,job_id,due_date,status,total,amount_paid) VALUES (?,?, 'today-client',?,'2026-01-01','sent',1000,?)").run(`inv${n}`, `I${n}`, `job${n}`, n === 7 ? 900 : n);
    db.prepare("INSERT INTO issues(id,title,status,severity,client_id) VALUES (?,?,'open',?,'today-client')").run(`issue${n}`, `Issue ${n}`, n === 7 ? 'critical' : 'low');
    db.prepare("INSERT INTO items(id,sku,name,current_stock,reorder_level) VALUES (?,?,?,0,5)").run(`item${n}`, `S${n}`, `Item ${n}`);
  }
  db.prepare("INSERT INTO activity_log(id,entity_type,entity_name,action,created_at) VALUES ('old-job','jobs','Older job','created','2020-01-01')").run();
  db.prepare("INSERT INTO activity_log(id,entity_type,entity_name,action,user_id,created_at) SELECT 'named-job','jobs','Named job','updated',id,'2021-01-01' FROM profiles WHERE email='admin@localhost'").run();
  for (let n = 0; n < 8; n++) db.prepare("INSERT INTO activity_log(id,entity_type,entity_name,action,created_at) VALUES (?, 'invoices','Recent invoice','created','2025-01-01')").run(`activity${n}`);
  const invite = await request(app).post('/api/auth/users').set('Authorization', `Bearer ${owner}`).send({ email: 'today@example.test', full_name: 'Today user' }).expect(200);
  const accepted = await request(app).post('/api/auth/accept-invite').send({ token: invite.body.invite_token, password: 'test-password-1' }).expect(200);
  restricted = accepted.body.token;
  db.prepare("INSERT INTO roles(id,name) VALUES ('today-role','Today role')").run();
  for (const resource of ['jobs', 'invoices', 'issues', 'inventory', 'settings']) {
    db.prepare("INSERT INTO role_permissions(id,role_id,resource_id,permission) SELECT ?, 'today-role',id,'read' FROM resources WHERE name=?").run(`today-${resource}`, resource);
  }
  db.prepare("DELETE FROM user_roles WHERE user_id=?").run(invite.body.user.id);
  db.prepare("INSERT INTO user_roles(id,user_id,role_id) VALUES ('today-user-role',?,'today-role')").run(invite.body.user.id);
}, 60000);

const today = (token: string, activityType = '') => request(app).post('/api/functions/workspace/today')
  .set('Authorization', `Bearer ${token}`).send({ today: '2026-01-02', activityType }).expect(200);

describe('Today dashboard', () => {
  it('counts full results, limits previews, ranks across all active jobs, and filters activity before limiting', async () => {
    const { body } = await today(owner, 'jobs');
    expect(body.invoices.count).toBe(8);
    expect(body.issues.open).toBe(8);
    expect(body.stock.low).toBe(8);
    expect(body.outstandingInvoices).toHaveLength(6);
    expect(body.openIssues).toHaveLength(6);
    expect(body.openIssues[0].severity).toBe('critical');
    expect(body.lowStock).toHaveLength(6);
    expect(body.topJobs[0]).toMatchObject({ id: 'job7', revenue: 900 });
    expect(body.activity).toContainEqual(expect.objectContaining({ id: 'old-job', system: 1 }));
    expect(body.activity).toContainEqual(expect.objectContaining({ id: 'named-job', system: 0, actor: expect.any(String) }));
    expect(body.activity.find((row: { id: string }) => row.id === 'named-job').actor).not.toBe('User');
    expect(body.activity.every((row: { entity_type: string }) => row.entity_type === 'jobs')).toBe(true);
  });

  it('withholds client and team joins and suppresses inaccessible resources', async () => {
    const { body } = await today(restricted);
    expect(body.outstandingInvoices[0].client).toBeNull();
    expect(body.openIssues[0].client).toBeNull();
    expect(body.upcoming[0].client).toBeNull();
    expect(body.activity.every((row: { actor: string }) => row.actor === 'User')).toBe(true);
    expect(body.banking).toBeUndefined();
    expect(body.received).toBeUndefined();
    const { getDatabase } = await import('../db/database.js');
    getDatabase().prepare("DELETE FROM role_permissions WHERE id='today-invoices'").run();
    const withoutInvoices = (await today(restricted)).body;
    expect(withoutInvoices.invoices).toBeUndefined();
    expect(withoutInvoices.outstandingInvoices).toBeUndefined();
    expect(withoutInvoices.topJobs).toBeUndefined();
    getDatabase().prepare("DELETE FROM role_permissions WHERE id='today-settings'").run();
    const withoutSettings = (await today(restricted)).body;
    expect(withoutSettings.activity).toBeUndefined();
    expect(withoutSettings.activityTypes).toBeUndefined();
  });
});
