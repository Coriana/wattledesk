import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { getDatabase } from '../db/database.js';
import { authMiddleware, getUserPermission, requirePermission, type AuthRequest } from '../middleware/auth.js';
import { logActivity } from '../utils/activityLogger.js';
import { todayLocalDate } from '../utils/dates.js';
import { previewJobNumber } from '../utils/numbering.js';
import { loadProfitLoss } from '../utils/profitLoss.js';

const router = Router();
router.use(authMiddleware);

function access(req: AuthRequest) {
  const rows = getDatabase().prepare(`SELECT name FROM resources r
    JOIN role_permissions p ON p.resource_id = r.id JOIN user_roles u ON u.role_id = p.role_id
    WHERE u.user_id = ? AND p.permission IN ('read','write')`).all(req.user!.id) as { name: string }[];
  return new Set(rows.map(row => row.name));
}

const unpaid = "status IN ('sent','partially_paid','overdue')";
const low = 'is_active = 1 AND reorder_level > 0 AND coalesce(current_stock,0) <= reorder_level';
const unbilled = (expenses: boolean) => `j.client_id IS NOT NULL AND (
  EXISTS (SELECT 1 FROM timesheets t WHERE t.job_id=j.id AND t.is_billable=1
    AND NOT EXISTS (SELECT 1 FROM invoice_lines l JOIN invoices i ON i.id=l.invoice_id WHERE i.status != 'void' AND l.timesheet_id=t.id))
  ${expenses ? `OR EXISTS (SELECT 1 FROM expenses e WHERE e.job_id=j.id AND e.is_billable=1
    AND NOT EXISTS (SELECT 1 FROM invoice_lines l JOIN invoices i ON i.id=l.invoice_id WHERE i.status != 'void' AND l.expense_id=e.id))` : ''})`;

// List pages and their drill-downs use the same definitions as Today.
function lists(read: Set<string>) {
  const client = read.has('clients') ? 'c.name' : 'NULL';
  return {
    jobs: {
      sql: `SELECT j.id,j.job_number,j.name,${client} AS client,j.status,j.budget,j.start_date,j.end_date,j.created_at,
        j.next_invoice_date, ${read.has('invoices') ? unbilled(read.has('expenses')) : '0'} AS ready
        FROM jobs j LEFT JOIN clients c ON c.id=j.client_id`,
      search: ['name','job_number','client'], sort: 'created_at', filters: ['status','ready','client'],
    },
    clients: {
      sql: `SELECT c.id,c.name,c.trading_name,c.abn,c.contact_name AS contact,
        c.contact_email AS email,c.contact_phone AS phone,
        CASE WHEN c.is_active=1 THEN 'active' ELSE 'inactive' END AS status
        FROM clients c`,
      search: ['name','trading_name','contact','email','phone','abn'], sort: 'name', filters: ['status'],
    },
    invoices: {
      sql: `SELECT i.id,i.invoice_number,${client} AS client,${read.has('clients') ? 'c.contact_email' : 'NULL'} AS email,
        i.issue_date,i.due_date,i.total,i.amount_paid,
        CASE WHEN i.status IN ('void','written_off') THEN 0 ELSE max(i.total-i.amount_paid,0) END AS balance,
        CASE WHEN i.status IN ('sent','partially_paid') AND i.due_date<date('now','localtime') THEN 'overdue' ELSE i.status END AS status
        FROM invoices i LEFT JOIN clients c ON c.id=i.client_id`,
      search: ['invoice_number','client'], sort: 'issue_date', filters: ['status','client'],
    },
    payments: {
      sql: `SELECT p.id,p.date,p.reference,p.amount,p.method,p.notes,
        ${read.has('invoices') ? 'i.invoice_number' : 'NULL'} AS invoice_number, p.invoice_id,${client} AS client,
        ${read.has('banking') ? "CASE WHEN p.method='credit' THEN 'credit' WHEN EXISTS(SELECT 1 FROM bank_transactions t WHERE t.matched_payment_id=p.id AND t.is_reconciled=1) THEN 'reconciled' ELSE 'pending' END" : 'NULL'} AS status
        FROM payments p JOIN invoices i ON i.id=p.invoice_id LEFT JOIN clients c ON i.client_id=c.id`,
      search:['reference','invoice_number','client','notes','method'],sort:'date',filters:['status','method'],
    },
    purchases: {
      sql:`SELECT p.*,${read.has('vendors') ? 'coalesce(v.name,p.vendor_name)' : 'p.vendor_name'} AS vendor,
        ${read.has('banking') ? "CASE WHEN EXISTS(SELECT 1 FROM bank_transactions t WHERE t.matched_purchase_id=p.id AND t.is_reconciled=1) THEN 'reconciled' ELSE 'pending' END" : 'NULL'} AS status
        FROM purchases p ${read.has('vendors') ? 'LEFT JOIN vendors v ON v.id=p.vendor_id' : ''}`,
      search:['reference','vendor','description','notes','payment_method'],sort:'date',filters:['status','vendor_id'],
    },
    issues: {
      sql: `SELECT i.id,i.title,${client} AS client,i.severity,i.status,i.created_at,i.due_date,i.vendor_id,i.description,
        (SELECT count(*) FROM issue_comments m WHERE m.issue_id=i.id) AS notes
        FROM issues i LEFT JOIN clients c ON c.id=i.client_id`,
      search: ['title','client','description'], sort: 'created_at', filters: ['status','severity','vendor_id','client'],
    },
    inventory: {
      sql: `SELECT id,sku,name,image_url,category,unit_cost,sales_price,current_stock,reorder_level,
        CASE WHEN is_active=0 THEN 'inactive' WHEN ${low} THEN 'low_stock' ELSE 'active' END AS status FROM items`,
      search: ['sku','name','category'], sort: 'name', filters: ['status','category'],
    },
    assets: {
      sql: `SELECT a.id,a.name,a.asset_tag,a.asset_type,a.serial_number,a.status,a.image_url,
        ${client} AS client,a.default_rental_rate,a.default_billing_frequency,a.warranty_end,
        CASE WHEN a.status='retired' THEN 'retired' WHEN a.assigned_client_id IS NULL AND a.assigned_job_id IS NULL THEN 'available' ELSE 'assigned' END AS availability
        FROM assets a LEFT JOIN clients c ON c.id=a.assigned_client_id`,
      search: ['name','asset_tag','serial_number','client','asset_type'], sort: 'name', filters: ['status','availability','asset_type'],
    },
    vendors: {
      sql:`SELECT v.id,v.name,v.contact_name,v.contact_email,v.contact_phone,v.credit_balance,
        CASE WHEN v.is_active THEN 'active' ELSE 'inactive' END AS status,
        ${read.has('purchases')?'(SELECT coalesce(sum(total),0) FROM purchases WHERE vendor_id=v.id)':'NULL'} AS spend
        FROM vendors v`,
      search:['name','contact_name','contact_email','contact_phone'],sort:'name',filters:['status'],
    },
    locations: {
      sql:`SELECT l.id,l.name,l.location_type,l.address_line1,l.city,l.state,l.postcode,l.phone,
        CASE WHEN l.is_active THEN 'active' ELSE 'inactive' END AS status,
        ${['clients','assets','vendors','jobs'].map(table=>`${read.has(table)?`(SELECT count(*) FROM ${table} WHERE location_id=l.id)`:'NULL'} AS ${table}`).join(',')}
        FROM locations l`,
      search:['name','address_line1','city','state','postcode','location_type'],sort:'name',filters:['status','location_type'],
    },
    kb: {
      sql:`SELECT a.id,a.title,a.summary,a.category,a.status,a.tags,a.updated_at,a.view_count,
        count(l.id) AS links,coalesce(sum(l.helped_resolve),0) AS resolved FROM kb_articles a
        LEFT JOIN kb_article_issues l ON l.article_id=a.id GROUP BY a.id`,
      search:['title','summary','category','tags'],sort:'updated_at',filters:['status','category'],
    },
    team: {
      sql:`SELECT p.id,coalesce(nullif(p.full_name,''),p.email) AS name,p.email,p.job_title,p.department,p.created_at,
        CASE WHEN p.is_active THEN 'active' ELSE 'inactive' END AS status,r.name AS role,r.id AS role_id
        FROM profiles p LEFT JOIN user_roles u ON u.user_id=p.id LEFT JOIN roles r ON r.id=u.role_id`,
      search:['name','email','job_title','department','role'],sort:'name',filters:['status','role'],
    },
  };
}

router.post('/list', (req: AuthRequest, res) => {
  const read = access(req);
  const sources = lists(read);
  const { resource, filters, sort, descending, search } = req.body;
  if (!Object.hasOwn(sources, resource) || !read.has(resource)) return void res.sendStatus(403);
  const source = sources[resource as keyof typeof sources];
  const db = getDatabase();
  const columns = db.prepare(source.sql).columns().map(col => col.name);
  const order = columns.includes(sort) ? sort : source.sort;
  const conditions = ['1=1'];
  const params: string[] = [];
  if (search) {
    conditions.push(`(${source.search.map(k => `instr(lower(${k}),lower(?))>0`).join(' OR ')})`);
    params.push(...source.search.map(() => String(search)));
  }
  function addFilter(field: string) {
    const values = String(filters[field]).split('|').slice(0, 10);
    conditions.push(`CAST(${field} AS TEXT) IN (${values.map(() => '?').join(',')})`);
    params.push(...values);
  }
  for (const field of source.filters) {
    if (!filters?.[field]) continue;
    if (field === 'status' && resource === 'invoices') continue;
    addFilter(field);
  }
  const where = () => `FROM (${source.sql}) WHERE ${conditions.join(' AND ')}`;
  // Count the whole search result before applying the selected status or page.
  let statusCounts: Record<string, number> | undefined;
  if (resource === 'invoices') {
    const counts = db.prepare(`SELECT status, count(*) AS count ${where()} GROUP BY status`)
      .all(...params) as { status: string; count: number }[];
    statusCounts = Object.fromEntries(counts.map(row => [row.status, row.count]));
    if (filters?.status) addFilter('status');
  }
  const clause = where();
  const count = db.prepare(`SELECT count(*) AS total ${clause}`).get(...params) as { total: number };
  const limit = Math.min(500, Math.max(1, parseInt(req.body.limit, 10) || 25));
  const offset = Math.max(0, parseInt(req.body.offset, 10) || 0);
  const rows = db.prepare(`SELECT * ${clause} ORDER BY ${order} COLLATE NOCASE ${descending ? 'DESC' : 'ASC'},id LIMIT ? OFFSET ?`).all(...params, limit, offset);
  const facets = Object.fromEntries(source.filters.filter(key=>['asset_type','category','role','location_type'].includes(key)).map(key=>[
    key,db.prepare(`SELECT DISTINCT ${key} AS name FROM (${source.sql}) WHERE ${key} IS NOT NULL AND ${key}!='' ORDER BY name`).all().map((row:{name:string})=>row.name),
  ]));
  res.json({ rows, total: count.total, facets, statusCounts });
});

router.post('/team-roles',requirePermission('team','write'),(req:AuthRequest,res)=>{
  res.json(getDatabase().prepare(`SELECT id,name,id=(SELECT default_role_id FROM company_settings LIMIT 1) AS is_default FROM roles WHERE id!='role-owner' OR
    EXISTS(SELECT 1 FROM user_roles WHERE user_id=? AND role_id='role-owner') ORDER BY name`).all(req.user!.id));
});

router.post('/profile',(req:AuthRequest,res)=>{
  const db = getDatabase();
  const fields = ['full_name','phone','birthday','address','emergency_contact_name','emergency_contact_phone','avatar_url'];
  if (req.body.profile) {
    db.prepare(`UPDATE profiles SET ${fields.map(key=>`${key}=?`).join(',')},updated_at=datetime('now') WHERE id=?`)
      .run(...fields.map(key=>req.body.profile[key] || null),req.user!.id);
  }
  res.json(db.prepare(`SELECT ${fields.join(',')} FROM profiles WHERE id=?`).get(req.user!.id));
});

router.post('/article-view',requirePermission('kb','read'),(req:AuthRequest,res)=>{
  getDatabase().prepare('UPDATE kb_articles SET view_count=coalesce(view_count,0)+1 WHERE id=?').run(req.body.id);
  res.json({success:true});
});

router.post('/adjust-stock',requirePermission('inventory','write'),(req:AuthRequest,res)=>{
  const {id,quantity,notes} = req.body;
  if (!Number.isFinite(quantity) || !quantity || !notes?.trim()) return void res.status(400).json({error:'Enter a stock change and reason.'});
  const db = getDatabase();
  const adjust = db.transaction(()=>{
    const row = db.prepare('SELECT name,unit_cost,current_stock FROM items WHERE id=?').get(id) as {name:string;unit_cost:number;current_stock:number};
    if (!row) throw new Error('Item not found');
    db.prepare(`INSERT INTO inventory_movements(id,item_id,movement_type,quantity,unit_cost,notes,created_by)
      VALUES(?,?,'adjust',?,?,?,?)`).run(randomUUID(),id,quantity,row.unit_cost,notes,req.user!.id);
    db.prepare('UPDATE items SET current_stock=coalesce(current_stock,0)+? WHERE id=?').run(quantity,id);
    logActivity({table:'items',action:'updated',entityId:id,entityName:row.name,userId:req.user!.id,
      oldValues:{current_stock:row.current_stock},newValues:{current_stock:row.current_stock+quantity}});
  });
  try { adjust();res.json({success:true}); }
  catch(err) {res.status(400).json({error:(err as Error).message});}
});

const setupInput = z.object({
  name:z.string().trim().min(1),abn:z.string(),address:z.string(),phone:z.string(),email:z.string(),
  trading:z.string().trim(),paypal:z.string(),currency:z.string().regex(/^[A-Z]{3}$/),locale:z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/),
  taxName:z.string().trim().min(1),taxRate:z.coerce.number().min(0).max(100),terms:z.coerce.number().int().min(0).max(365),
  prefix:z.string().trim().regex(/[^\s-]/),number:z.coerce.number().int().positive().lt(Number.MAX_SAFE_INTEGER),account:z.string().trim(),
  bank:z.string(),bsb:z.string(),accountNumber:z.string(),opening:z.coerce.number().finite(),openingDate:z.string().date(),
});

router.post('/setup',requirePermission('settings','write'),async(req:AuthRequest,res)=>{
  const input=setupInput.safeParse(req.body);
  if (!input.success) return void res.status(400).json({error:`Check ${input.error.issues[0].path.join(' ')} before saving.`});
  const d=input.data;
  if (!d.account && (d.bank || d.bsb || d.accountNumber || d.opening)) return void res.status(400).json({error:'Enter an account name.'});
  if (d.account && await getUserPermission(req.user!.id,'banking')!=='write') return void res.sendStatus(403);
  const db=getDatabase();
  const setup=db.transaction(()=>{
    const settings=db.prepare('SELECT id FROM company_settings WHERE setup_completed=0 LIMIT 1').get() as {id:string};
    if (!settings) throw new Error('Setup has already finished. Refresh to continue.');
    const tax=db.prepare('SELECT id FROM tax_rates WHERE is_default=1 LIMIT 1').get() as {id:string};
    const taxId=tax?.id || randomUUID();
    db.prepare(`INSERT INTO tax_rates(id,name,rate,is_default) VALUES(?,?,?,1)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,rate=excluded.rate,is_active=1`).run(taxId,d.taxName,d.taxRate);
    db.prepare(`UPDATE company_settings SET name=?,abn=?,address=?,phone=?,email=?,currency=?,currency_locale=?,trading_name=?,
      default_tax_rate_id=?,default_tax_rate=?,default_payment_terms=?,invoice_prefix=?,invoice_next_number=?,setup_completed=1,
      updated_at=datetime('now') WHERE id=?`).run(d.name,d.abn,d.address,d.phone,d.email,d.currency,d.locale,d.trading,
        taxId,d.taxRate,d.terms,d.prefix,d.number,settings.id);
    if (d.account) db.prepare(`INSERT INTO bank_accounts(id,name,bank_name,bsb,account_number,opening_balance,current_balance,opening_balance_date,is_default)
      VALUES(?,?,?,?,?,?,?,?,NOT EXISTS(SELECT 1 FROM bank_accounts WHERE is_default=1))`)
      .run(randomUUID(),d.account,d.bank,d.bsb,d.accountNumber,d.opening,d.opening,d.openingDate);
    if (d.trading || d.paypal || d.account) db.prepare(`INSERT INTO trading_names(id,name,bank_name,bank_account_name,bank_bsb,bank_account_number,paypal_email,is_default)
      VALUES(?,?,?,?,?,?,?,NOT EXISTS(SELECT 1 FROM trading_names WHERE is_default=1))`)
      .run(randomUUID(),d.trading || d.name,d.bank,d.account,d.bsb,d.accountNumber,d.paypal);
    logActivity({table:'company_settings',entityId:settings.id,entityName:d.name,action:'updated',userId:req.user!.id,oldValues:null,newValues:{setup_completed:true}});
  });
  try {setup();res.json({success:true});}
  catch(err) {res.status(409).json({error:(err as Error).message});}
});

router.post('/today', (req: AuthRequest, res) => {
  const read = access(req);
  const db = getDatabase();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(req.body.today) ? req.body.today : todayLocalDate();
  const one = (sql: string, ...params: string[]) => db.prepare(sql).get(...params);
  const all = (sql: string, ...params: string[]) => db.prepare(sql).all(...params);
  const cash = `coalesce(method,'') != 'credit'`;
  const activityType = typeof req.body.activityType === 'string' ? req.body.activityType : '';
  const graph = (source: string, amount: string, filter: string) => all(
    `SELECT substr(date,1,7) AS month,sum(${amount}) AS total FROM ${source}
     WHERE ${filter} AND date BETWEEN date(?,'start of month','-11 months') AND ? GROUP BY month`, date, date);
  const info = lists(read);
  res.json({
    setup:read.has('settings')?one(`SELECT CASE WHEN name='My Company' THEN '' ELSE name END AS name,
      coalesce(email,'') AS email,coalesce(phone,'') AS phone,coalesce(address,'') AS address,coalesce(abn,'') AS abn,
      currency,currency_locale AS locale,invoice_prefix AS prefix,cast(invoice_next_number AS TEXT) AS number,
      cast(default_payment_terms AS TEXT) AS terms,cast(default_tax_rate AS TEXT) AS taxRate
      FROM company_settings WHERE setup_completed=0 LIMIT 1`):undefined,
    invoices: read.has('invoices') ? one(`SELECT count(*) AS count,coalesce(sum(total-amount_paid),0) AS outstanding,
      count(*) FILTER (WHERE status='overdue' OR due_date<?) AS late,
      coalesce(sum(total-amount_paid) FILTER (WHERE status='overdue' OR due_date<?),0) AS overdue
      FROM invoices WHERE ${unpaid}`, date, date) : undefined,
    outstandingInvoices: read.has('invoices') ? all(`SELECT i.id,i.invoice_number,i.due_date,
      max(i.total-i.amount_paid,0) AS balance,${read.has('clients') ? 'c.name' : 'NULL'} AS client
      FROM invoices i ${read.has('clients') ? 'LEFT JOIN clients c ON c.id=i.client_id' : ''}
      WHERE i.${unpaid} ORDER BY i.due_date IS NULL,i.due_date,i.id LIMIT 6`) : undefined,
    received: read.has('payments') ? graph('payments', 'amount', cash) : undefined,
    spent: read.has('purchases') ? graph('purchases', 'total', '1=1') : undefined,
    issues: read.has('issues') ? one(`SELECT count(*) AS open,count(*) FILTER (WHERE severity='critical') AS critical
      FROM issues WHERE status IN ('open','in_progress')`) : undefined,
    openIssues: read.has('issues') ? all(`SELECT i.id,i.title,i.severity,i.status,${read.has('clients') ? 'c.name' : 'NULL'} AS client
      FROM issues i ${read.has('clients') ? 'LEFT JOIN clients c ON c.id=i.client_id' : ''}
      WHERE i.status IN ('open','in_progress')
      ORDER BY CASE i.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,i.created_at DESC,i.id LIMIT 6`) : undefined,
    stock: read.has('inventory') ? one(`SELECT count(*) AS low FROM items WHERE ${low}`) : undefined,
    lowStock: read.has('inventory') ? all(`SELECT id,name,sku,coalesce(current_stock,0) AS current_stock,reorder_level
      FROM items WHERE ${low} ORDER BY current_stock-reorder_level,name,id LIMIT 6`) : undefined,
    banking: read.has('banking') ? all(`SELECT b.id,b.name,b.current_balance AS balance,count(t.id) AS unmatched
      FROM bank_accounts b LEFT JOIN bank_transactions t ON t.bank_account_id=b.id AND t.is_reconciled=0
      WHERE b.is_active=1 GROUP BY b.id ORDER BY unmatched DESC,b.name`) : undefined,
    jobs: read.has('jobs') ? one(`SELECT count(*) FILTER (WHERE status='active') AS active,
      count(*) FILTER (WHERE ready=1) AS ready FROM (${info.jobs.sql})`) : undefined,
    upcoming: read.has('jobs') ? all(`SELECT * FROM (${info.jobs.sql}) WHERE status='active'
      ORDER BY end_date IS NULL,end_date,created_at DESC LIMIT 6`) : undefined,
    topJobs: read.has('jobs') && read.has('invoices') ? all(`SELECT j.id,j.name,j.job_number,
      coalesce((SELECT sum(i.amount_paid) FROM invoices i WHERE i.job_id=j.id AND i.status NOT IN ('draft','void')),0) AS revenue
      FROM jobs j WHERE j.status='active' ORDER BY revenue DESC,j.name COLLATE NOCASE,j.id LIMIT 5`) : undefined,
    recurring: read.has('jobs') ? all(`SELECT id,name,next_invoice_date FROM jobs WHERE is_recurring=1
      AND status='active' AND next_invoice_date IS NOT NULL ORDER BY next_invoice_date LIMIT 4`) : undefined,
    activityTypes: read.has('settings') ? all(`SELECT DISTINCT entity_type FROM activity_log WHERE entity_type IS NOT NULL AND entity_type!='' ORDER BY entity_type`) : undefined,
    activity: read.has('settings') ? all(`SELECT a.id,a.action,a.entity_name,a.entity_type,a.entity_id,a.created_at,
      ${read.has('team') ? "coalesce(nullif(p.full_name,''),nullif(p.email,''),'Unknown user')" : "'User'"} AS actor,
      CASE WHEN a.user_id IS NULL THEN 1 ELSE 0 END AS system
      FROM activity_log a ${read.has('team') ? 'LEFT JOIN profiles p ON p.id=a.user_id' : ''}
      ${activityType ? 'WHERE a.entity_type=?' : ''}
      ORDER BY a.created_at DESC,a.id DESC LIMIT 6`, ...(activityType ? [activityType] : [])) : undefined,
  });
});

function jobMargins(read: Set<string>, job?: string) {
  if (!['reports', 'jobs', 'invoices', 'expenses', 'inventory'].every(resource => read.has(resource))) return [];
  const canReadClients = read.has('clients');
  const canReadPurchases = read.has('purchases');

  // Allocate before-tax costs using the same cumulative rounding as purchase entry.
  // Older purchases may have allocations without a matching expense, or a linked
  // expense containing the original tax-inclusive amount.
  const purchaseCosts = canReadPurchases ? `
    allocation_shares AS (
      SELECT a.*,p.amount AS net,p.total AS gross,
        sum(a.amount) OVER (PARTITION BY a.purchase_id ORDER BY a.rowid) AS allocated
      FROM purchase_allocations a JOIN purchases p ON p.id=a.purchase_id
    ),
    allocated_job_costs AS (
      SELECT purchase_id,job_id,
        sum(coalesce(round(net*round(allocated,2)/nullif(gross,0),2)
          -round(net*round(allocated-amount,2)/nullif(gross,0),2),amount)) AS cost
      FROM allocation_shares WHERE allocation_type='job_expense' AND job_id IS NOT NULL
      GROUP BY purchase_id,job_id
    ),
    purchase_costs AS (
      SELECT job_id,cost FROM allocated_job_costs
      UNION ALL
      SELECT e.job_id,e.amount FROM expenses e WHERE e.purchase_id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM allocated_job_costs a WHERE a.purchase_id=e.purchase_id AND a.job_id=e.job_id
        )
    ),` : '';

  return getDatabase().prepare(`WITH ${purchaseCosts} totals AS (
    SELECT j.id,j.job_number,j.name,j.status,${canReadClients ? 'c.name' : 'NULL'} AS client_name,
      coalesce((SELECT sum(subtotal) FROM invoices WHERE job_id=j.id AND status NOT IN ('void','draft')),0) AS income,
      coalesce((SELECT sum(round(subtotal * max(total-coalesce(amount_paid,0),0)/nullif(total,0),2)) FROM invoices
        WHERE job_id=j.id AND status='written_off'),0) AS bad_debt,
      coalesce((SELECT sum(t.hours * coalesce(p.hourly_rate,0)) FROM timesheets t LEFT JOIN profiles p ON p.id=t.user_id
        WHERE t.job_id=j.id),0) AS labour,
      coalesce((SELECT sum(t.hours) FROM timesheets t LEFT JOIN profiles p ON p.id=t.user_id
        WHERE t.job_id=j.id AND p.hourly_rate IS NULL),0) AS uncosted_hours,
      coalesce((SELECT sum(amount) FROM expenses WHERE job_id=j.id
        ${canReadPurchases ? 'AND purchase_id IS NULL' : ''}),0) AS expenses,
      ${canReadPurchases ? 'coalesce((SELECT round(sum(cost),2) FROM purchase_costs WHERE job_id=j.id),0)' : 'NULL'} AS purchases,
      coalesce((SELECT sum(abs(quantity)*unit_cost) FROM inventory_movements WHERE job_id=j.id AND movement_type='consume'),0) AS materials
    FROM jobs j ${canReadClients ? 'LEFT JOIN clients c ON c.id=j.client_id' : ''} ${job ? 'WHERE j.id=?' : ''})
    SELECT *,round(income-bad_debt-labour-expenses-coalesce(purchases,0)-materials,2) AS profit
    FROM totals ORDER BY income DESC,name,id`).all(...(job ? [job] : []));
}

const profitLossInput = z.object({
  basis: z.enum(['accrual', 'cash']).default('accrual'),
  from: z.string().date(),
  to: z.string().date(),
}).refine(({ from, to }) => from <= to);

router.post('/profit-loss', requirePermission('reports', 'read'), (req: AuthRequest, res) => {
  const input = profitLossInput.safeParse(req.body);
  if (!input.success) return void res.status(400).json({ error: 'Choose a valid date range and reporting basis.' });
  const { from, to, basis } = input.data;
  const read = access(req);
  const required = ['invoices', 'expenses', 'purchases'];
  if (basis === 'cash') required.push('payments');
  if (!required.every(resource => read.has(resource))) return void res.sendStatus(403);
  res.json(loadProfitLoss(getDatabase(), read, basis, from, to));
});

router.post('/profitability',requirePermission('reports','read'),(req:AuthRequest,res)=>{
  res.json(jobMargins(access(req),req.body.id));
});

router.post('/job', requirePermission('jobs','read'), (req: AuthRequest, res) => {
  const read = access(req);
  const { id } = req.body;
  const db = getDatabase();
  const job = id === 'new' ? null : db.prepare('SELECT * FROM jobs WHERE id=?').get(id);
  if (!job && id !== 'new') return void res.status(404).json({ error:'Job not found' });
  const settings = db.prepare(`SELECT default_hourly_rate,default_billable_expenses,default_billable_time,
    default_billing_in_advance FROM company_settings LIMIT 1`).get();
  const billed = (key: string) => `EXISTS (SELECT 1 FROM invoice_lines l JOIN invoices i ON i.id=l.invoice_id
    WHERE l.${key}=e.id AND i.status!='void') AS billed`;
  res.json({
    job, settings, number: id === 'new' ? previewJobNumber() : undefined,
    margin:job ? jobMargins(read,id)[0] : undefined,
    clients: read.has('clients') ? db.prepare('SELECT id,name,location_id,default_billable_time,default_billable_expenses FROM clients ORDER BY name').all() : [],
    trading: db.prepare('SELECT id,name,is_default FROM trading_names WHERE is_active=1 ORDER BY is_default DESC,name').all(),
    time: db.prepare(`SELECT e.*,${billed('timesheet_id')},p.full_name FROM timesheets e LEFT JOIN profiles p ON p.id=e.user_id
      WHERE job_id=? ORDER BY date DESC, e.created_at DESC`).all(id),
    expenses: read.has('expenses') ? db.prepare(`SELECT e.*,${billed('expense_id')} FROM expenses e WHERE job_id=? ORDER BY date DESC`).all(id) : [],
    invoices: read.has('invoices') ? db.prepare('SELECT * FROM invoices WHERE job_id=? ORDER BY issue_date DESC').all(id) : [],
    equipment: read.has('assets') ? db.prepare(`SELECT e.*,a.name,a.asset_tag,${billed('job_asset_id')} FROM job_assets e
      JOIN assets a ON e.asset_id=a.id WHERE e.job_id=? ORDER BY rental_start_date DESC`).all(id) : [],
    materials: read.has('inventory') ? db.prepare(`SELECT m.*,i.name FROM inventory_movements m JOIN items i ON i.id=m.item_id
      WHERE m.job_id=? AND m.movement_type='consume' ORDER BY m.created_at DESC`).all(id) : [],
  });
});

router.post('/material', requirePermission('inventory','write'), requirePermission('jobs','write'), (req: AuthRequest, res) => {
  const { job, item, quantity, notes, undo } = req.body;
  const db = getDatabase();
  const change = db.transaction(() => {
    const row = db.prepare('SELECT * FROM items WHERE id=?').get(item) as { name: string; unit_cost: number; current_stock: number };
    if (!row) throw new Error('Item no longer available');
    let delta = -Number(quantity);
    if (undo) {
      const old = db.prepare(`DELETE FROM inventory_movements WHERE id=? AND job_id=? AND item_id=? AND movement_type='consume'
        RETURNING quantity`).get(undo,job,item) as { quantity: number };
      if (!old) throw new Error('Movement already removed');
      delta = -old.quantity;
    } else {
      if (!Number.isFinite(delta) || delta >= 0) throw new Error('Enter a positive quantity');
      if (row.current_stock + delta < 0 && !req.body.allowNegative) throw new Error('Stock changed. Review available quantity.');
      db.prepare(`INSERT INTO inventory_movements(id,job_id,item_id,movement_type,quantity,notes,unit_cost,created_by)
        VALUES(?,?,?,'consume',?,?,?,?)`).run(randomUUID(),job,item,delta,notes || null,row.unit_cost,req.user!.id);
    }
    db.prepare('UPDATE items SET current_stock=coalesce(current_stock,0)+? WHERE id=?').run(delta,item);
    logActivity({ table:'items',action:'updated',entityId:item,entityName:row.name,userId:req.user!.id,source:'browser',
      oldValues:{current_stock:row.current_stock},newValues:{current_stock:row.current_stock+delta} });
  });
  try { change(); res.json({ success:true }); }
  catch (err) { res.status(400).json({error:(err as Error).message}); }
});

const statementImport = z.object({
  id:z.string().min(1),duplicates:z.enum(['skip','overwrite','import']),
  rows:z.array(z.object({
    date:z.string().date(),description:z.string().trim().min(1),amount:z.number().finite().refine(n=>Math.abs(n)>=0.01),
    balance:z.number().finite().nullish(),
  })).min(1),
});

router.post('/statement-import',requirePermission('banking','write'),(req:AuthRequest,res)=>{
  const input = statementImport.safeParse(req.body);
  if (!input.success) return void res.status(400).json({error:'Check the mapped columns, dates and amounts before importing.'});
  const {id,duplicates,rows} = input.data;
  const db = getDatabase();
  const batch = randomUUID();
  const apply = db.transaction(()=>{
    const find = db.prepare(`SELECT id,is_reconciled,import_batch_id FROM bank_transactions
      WHERE bank_account_id=? AND date=? AND lower(trim(description))=lower(?) AND amount=round(?,2)`);
    const remove = db.prepare('DELETE FROM bank_transactions WHERE id=?');
    const insert = db.prepare(`INSERT INTO bank_transactions(id,bank_account_id,date,description,amount,balance_after,import_batch_id,imported_at)
      VALUES(?,?,?,?,round(?,2),?,?,datetime('now'))`);
    let imported=0, replaced=0;
    for (const row of rows) {
      if (duplicates!=='import') {
        const prior = find.all(id,row.date,row.description,row.amount) as {id:string;is_reconciled:number;import_batch_id:string}[];
        if (prior.length && (duplicates==='skip' || prior.some(t=>t.import_batch_id===batch))) continue;
        if (prior.some(t=>t.is_reconciled)) throw new Error('A duplicate is already reconciled. Skip duplicates or undo the match first.');
        for (const t of prior) replaced+=remove.run(t.id).changes;
      }
      insert.run(randomUUID(),id,row.date,row.description,row.amount,row.balance ?? null,batch);
      imported++;
    }
    const result={imported,replaced,skipped:rows.length-imported};
    if (imported) logActivity({table:'bank_accounts',entityId:id,entityName:'Statement import',action:'updated',userId:req.user!.id,oldValues:null,newValues:result});
    return result;
  });
  try { res.json(apply()); }
  catch(err) { res.status(409).json({error:(err as Error).message}); }
});

router.post('/statement',requirePermission('banking','read'),(req:AuthRequest,res)=>{
  const db = getDatabase();
  const read = access(req);
  const id = req.body.id;
  const transactions = db.prepare(`SELECT t.*,${read.has('invoices') ? 'i.invoice_number' : 'NULL'} AS invoice_number,
    ${read.has('purchases') ? 's.description' : 'NULL'} AS purchase FROM bank_transactions t
    LEFT JOIN payments p ON p.id=t.matched_payment_id LEFT JOIN invoices i ON p.invoice_id=i.id
    LEFT JOIN purchases s ON s.id=t.matched_purchase_id WHERE t.bank_account_id=? ORDER BY t.date DESC,t.created_at DESC`).all(id);
  const payments = read.has('payments') ? db.prepare(`SELECT p.id,p.amount,p.date,p.reference,${read.has('invoices') ? 'i.invoice_number' : 'p.method'} AS label
    FROM payments p JOIN invoices i ON i.id=p.invoice_id WHERE coalesce(p.method,'')!='credit' AND (p.bank_account_id IS NULL OR p.bank_account_id=?)
    AND NOT EXISTS (SELECT 1 FROM bank_transactions t WHERE t.matched_payment_id=p.id AND t.is_reconciled=1)`).all(id) : [];
  const purchases = read.has('purchases') ? db.prepare(`SELECT p.id,-p.total AS amount,p.date,p.reference,p.description AS label FROM purchases p
    WHERE (p.bank_account_id IS NULL OR p.bank_account_id=?) AND NOT EXISTS (SELECT 1 FROM bank_transactions t WHERE t.matched_purchase_id=p.id AND t.is_reconciled=1)`).all(id) : [];
  res.json({transactions,candidates:[...payments,...purchases]});
});

router.post('/reconcile',requirePermission('banking','write'),(req:AuthRequest,res)=>{
  const { id, match, undo } = req.body;
  const db = getDatabase();
  const read = access(req);
  const change = db.transaction(()=>{
    const tx = db.prepare('SELECT * FROM bank_transactions WHERE id=?').get(id) as {bank_account_id:string;amount:number;is_reconciled:number;balance_effect:number};
    if (!tx || !!tx.is_reconciled !== !!undo) throw new Error('Statement changed. Refresh and try again.');
    const deposit = tx.amount>0;
    let effect = 0;
    if (match && !undo) {
      const table = deposit ? 'payments' : 'purchases';
      const fk = deposit ? 'matched_payment_id' : 'matched_purchase_id';
      const candidate = read.has(table) && db.prepare(`SELECT p.bank_account_id FROM ${table} p WHERE p.id=? AND (p.bank_account_id IS NULL OR p.bank_account_id=?)
        AND ${deposit ? "coalesce(p.method,'')!='credit' AND round(p.amount,2)" : 'round(-p.total,2)'}=round(?,2)
        AND NOT EXISTS (SELECT 1 FROM bank_transactions WHERE ${fk}=p.id AND is_reconciled=1)`).get(match,tx.bank_account_id,tx.amount) as {bank_account_id:string};
      if (!candidate) throw new Error('Match no longer available. Choose a different entry.');
      // Payments already assigned to an account were posted at entry time.
      if (!candidate.bank_account_id) effect=tx.amount;
    }
    const delta=undo ? -tx.balance_effect : effect;
    if (delta) db.prepare('UPDATE bank_accounts SET current_balance=round(current_balance+?,2) WHERE id=?').run(delta,tx.bank_account_id);
    db.prepare(`UPDATE bank_transactions SET is_reconciled=?,reconciled_at=?,reconciled_by=?,matched_payment_id=?,matched_purchase_id=?,balance_effect=? WHERE id=?`)
      .run(undo?0:1,undo?null:new Date().toISOString(),undo?null:req.user!.id,!undo && deposit ? match || null:null,!undo && !deposit ? match || null:null,effect,id);
    logActivity({table:'bank_transactions',entityId:id,entityName:'Statement match',action:'updated',userId:req.user!.id,oldValues:tx,
      newValues:db.prepare('SELECT * FROM bank_transactions WHERE id=?').get(id)});
  });
  try { change();res.json({success:true}); }
  catch(err) {res.status(409).json({error:(err as Error).message});}
});

export default router;
