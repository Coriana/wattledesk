import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getDatabase } from '../db/database.js';
import { authMiddleware, getUserPermission, requirePermission, type AuthRequest } from '../middleware/auth.js';
import { logActivity } from '../utils/activityLogger.js';
import { invoiceTradingNames } from '../utils/invoice.js';
import { allocateInvoiceNumber, previewInvoiceNumber } from '../utils/numbering.js';

const router = Router();
router.use(authMiddleware);
const round = (amount: number) => Math.round((amount + Number.EPSILON) * 100) / 100;
const date = z.string().date();
const line = z.object({
  description:z.string().trim().min(1),quantity:z.number().finite().positive(),unit_price:z.number().finite(),
  tax_rate:z.number().min(0).max(100).nullish().transform(value => value ?? 0),tax_rate_id:z.string().nullish(),tax_name:z.string().nullish(),
  timesheet_id:z.string().nullish(),expense_id:z.string().nullish(),job_asset_id:z.string().nullish(),
  item_id:z.string().nullish(),unit:z.string().nullish(),account_id:z.string().nullish(),
});
const draft = z.object({
  id:z.string().min(1).optional(), invoice_number:z.string().trim().min(1).optional(), client_id:z.string().min(1),
  job_id:z.string().nullish(), issue_date:date, due_date:date, notes:z.string().nullish(),terms:z.string().nullish(),
  lines:z.array(line).min(1),
}).refine(values => values.due_date >= values.issue_date, { path: ['due_date'] });

interface Invoice {
  id:string; client_id:string; invoice_number:string; status:string; amount_paid:number; total:number;
}

router.post('/invoice',requirePermission('invoices','read'),async (req:AuthRequest,res) => {
  const db = getDatabase();
  const { id } = req.body ?? {};
  if (typeof id !== 'string' || !id) return void res.status(400).json({error:'Invoice ID is required.'});
  const read = async (key:string) => await getUserPermission(req.user!.id,key) !== 'none';
  const invoice = id === 'new' ? null : db.prepare('SELECT * FROM invoices WHERE id=?').get(id) as Invoice;
  if (!invoice && id !== 'new') return void res.status(404).json({error:'Invoice not found'});
  const company = db.prepare('SELECT * FROM company_settings LIMIT 1').get() ?? {name:'WattleDesk'};
  res.json({
    invoice, company, number:invoice ? invoice.invoice_number : previewInvoiceNumber(),
    lines:db.prepare('SELECT * FROM invoice_lines WHERE invoice_id=? ORDER BY sort_order').all(id),
    clients:await read('clients') ? db.prepare(`SELECT c.id,c.name,c.billing_address,c.payment_terms,nullif(trim(c.contact_email),'') AS email,
      (SELECT coalesce(sum(max(0,amount_paid-total)),0) FROM invoices i WHERE i.client_id=c.id AND status='paid' AND i.id!=?) AS credit
      FROM clients c ORDER BY c.name`).all(id) : [],
    jobs:await read('jobs') ? db.prepare('SELECT id,name,job_number,client_id,trading_name_id FROM jobs ORDER BY name').all() : [],
    trading:invoiceTradingNames(),
    defaultTrading:db.prepare('SELECT id FROM trading_names WHERE is_default=1 AND is_active=1 LIMIT 1').pluck().get(),
    taxes:db.prepare('SELECT id,name,rate,is_default FROM tax_rates WHERE is_active=1 ORDER BY is_default DESC,name').all(),
    payments:await read('payments') ? db.prepare('SELECT * FROM payments WHERE invoice_id=? ORDER BY date DESC').all(id) : [],
    history:db.prepare(`SELECT action,created_at,json_extract(new_values,'$.status') AS status,
      json_extract(new_values,'$.emailed_to') AS emailed_to,json_extract(new_values,'$.reminder') AS reminder FROM activity_log
      WHERE entity_type='invoices' AND entity_id=? ORDER BY created_at DESC LIMIT 20`).all(id),
  });
});

router.post('/save-invoice',requirePermission('invoices','write'),(req:AuthRequest,res) => {
  const input = draft.safeParse(req.body);
  if (!input.success) return void res.status(400).json({error:`Check ${input.error.issues[0].path.join(' · ')} before saving.`});
  const db = getDatabase();
  const { lines, invoice_number, ...values } = input.data;
  const id = values.id || randomUUID();
  const save = db.transaction(() => {
    const before = db.prepare('SELECT * FROM invoices WHERE id=?').get(id) as Invoice;
    if (values.id && before?.status !== 'draft') throw new Error('This invoice is locked. Refresh to see its current status.');
    if (!db.prepare('SELECT 1 FROM clients WHERE id=?').get(values.client_id)) {
      throw new Error('Choose a valid client.');
    }
    if (values.job_id && !db.prepare('SELECT 1 FROM jobs WHERE id=? AND client_id=?').get(values.job_id,values.client_id)) {
      throw new Error('Choose a job belonging to this client.');
    }
    const items = lines.map(l => {
      const base = round(l.quantity*l.unit_price);
      const tax = round(base*l.tax_rate/100);
      return { ...l, base, tax, line_total:round(base+tax) };
    });
    const subtotal = round(items.reduce((n,l)=>n+l.base,0));
    const tax_total = round(items.reduce((n,l)=>n+l.tax,0));
    const total = round(subtotal+tax_total);
    if (!Number.isFinite(total) || total < 0) throw new Error('The invoice total must be zero or greater and finite.');
    const number = invoice_number ?? before?.invoice_number ?? allocateInvoiceNumber();
    const fields = { notes:null,terms:null,job_id:null,...values,id,invoice_number:number,subtotal,tax_total,total };
    if (before) {
      db.prepare(`UPDATE invoices SET invoice_number=@invoice_number,client_id=@client_id,job_id=@job_id,issue_date=@issue_date,
        due_date=@due_date,notes=@notes,terms=@terms,subtotal=@subtotal,tax_total=@tax_total,total=@total,updated_at=datetime('now') WHERE id=@id`).run(fields);
      db.prepare('DELETE FROM invoice_lines WHERE invoice_id=?').run(id);
    } else {
      db.prepare(`INSERT INTO invoices(id,invoice_number,client_id,job_id,issue_date,due_date,notes,terms,subtotal,tax_total,total,created_by)
        VALUES(@id,@invoice_number,@client_id,@job_id,@issue_date,@due_date,@notes,@terms,@subtotal,@tax_total,@total,@user)`).run({...fields,user:req.user!.id});
    }
    const insert = db.prepare(`INSERT INTO invoice_lines(id,invoice_id,description,quantity,unit_price,tax_rate,tax_rate_id,tax_name,
      line_total,sort_order,timesheet_id,expense_id,job_asset_id,item_id,unit,account_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    items.forEach((item,i) => {
      for (const [key,source] of [['timesheet_id','timesheets'],['expense_id','expenses'],['job_asset_id','job_assets']] as const) {
        if (!item[key]) continue;
        const valid = values.job_id && db.prepare(`SELECT 1 FROM ${source} WHERE id=? AND job_id=?`).get(item[key],values.job_id);
        const duplicate = db.prepare(`SELECT 1 FROM invoice_lines l JOIN invoices i ON l.invoice_id=i.id WHERE l.${key}=? AND i.status!='void'`).get(item[key]);
        if (!valid || duplicate) throw new Error(`Line ${i+1} is already invoiced or belongs to another job. Refresh the job and try again.`);
      }
      insert.run(randomUUID(),id,item.description,item.quantity,item.unit_price,item.tax_rate,item.tax_rate_id ?? null,item.tax_name ?? null,
        item.line_total,i,item.timesheet_id ?? null,item.expense_id ?? null,item.job_asset_id ?? null,item.item_id ?? null,item.unit ?? null,item.account_id ?? null);
    });
    const after = db.prepare('SELECT * FROM invoices WHERE id=?').get(id);
    logActivity({table:'invoices',action:before ? 'updated' : 'created',entityId:id,entityName:number,userId:req.user!.id,oldValues:before ?? null,newValues:after});
  });
  try { save.immediate();res.json({id}); }
  catch (err) { res.status(409).json({error:(err as Error).message}); }
});

router.post('/invoice-status',requirePermission('invoices','write'),(req:AuthRequest,res) => {
  const { id, ids, action } = req.body ?? {};
  const db = getDatabase();
  const selected = z.array(z.string().min(1)).min(1).max(100).safeParse(ids ?? [id]);
  if (!selected.success || (ids && !['sent','void'].includes(action))) return void res.status(400).json({error:'Select draft invoices.'});
  const change = db.transaction(()=>{
    for (const key of new Set(selected.data)) {
      const before = db.prepare('SELECT * FROM invoices WHERE id=?').get(key) as Invoice;
      const permitted = before && (before.status==='draft' ? ['delete','sent','void'].includes(action) :
        !ids && ['sent','partially_paid','overdue'].includes(before.status) && (action==='written_off' || action==='void' && !before.amount_paid));
      if (!permitted) throw new Error('An invoice has changed. Refresh to check its status.');
      const removed = action==='delete';
      if (removed) db.prepare('DELETE FROM invoices WHERE id=?').run(key);
      else db.prepare("UPDATE invoices SET status=?,updated_at=datetime('now') WHERE id=?").run(action,key);
      logActivity({table:'invoices',action:removed?'deleted':'updated',entityId:key,entityName:before.invoice_number,userId:req.user!.id,
        oldValues:before,newValues:removed ? null : {...before,status:action}});
    }
  });
  try { change.immediate();res.json({success:true}); }
  catch(err) { res.status(409).json({error:(err as Error).message}); }
});

router.post('/payment-summary', async (req:AuthRequest,res) => {
  if (!req.user) return void res.status(401).json({error:'Authentication required'});
  const [payments, purchases] = await Promise.all([
    getUserPermission(req.user.id,'payments'),
    getUserPermission(req.user.id,'purchases'),
  ]);
  if (payments === 'none' && purchases === 'none') return void res.status(403).json({error:'Access denied'});

  const db = getDatabase();
  const income = payments === 'none' ? null : db.prepare(`
    SELECT round(coalesce(sum(amount),0),2) AS total, count(*) AS count
    FROM payments WHERE coalesce(method,'') != 'credit'
  `).get() as {total:number;count:number};
  const expenses = purchases === 'none' ? null : db.prepare(`
    SELECT round(coalesce(sum(total),0),2) AS total, count(*) AS count FROM purchases
  `).get() as {total:number;count:number};
  res.json({income, expenses, net:income && expenses ? round(income.total-expenses.total) : null});
});

// The receipt form needs outstanding balances and unused credit, not a copy
// of every paid invoice in the workspace. A direct invoice link needs one row.
router.post('/receipt-options', requirePermission('payments', 'write'), requirePermission('invoices', 'write'), async (req: AuthRequest, res) => {
  const input = z.object({ invoiceId: z.string().min(1).optional() }).safeParse(req.body);
  if (!input.success) return void res.status(400).json({ error: 'Choose an invoice.' });
  const { invoiceId } = input.data;
  const db = getDatabase();
  const showClients = await getUserPermission(req.user!.id, 'clients') !== 'none';
  const canDeposit = await getUserPermission(req.user!.id, 'banking') === 'write';
  const invoices = db.prepare(`
    WITH credits AS (
      SELECT client_id,round(sum(round(amount_paid-total,2)),2) AS available
      FROM invoices WHERE status='paid' AND amount_paid>total
      GROUP BY client_id
    )
    SELECT i.id,i.invoice_number,${showClients ? 'c.name' : 'NULL'} AS client,
      round(max(0,i.total-coalesce(i.amount_paid,0)),2) AS due,coalesce(cr.available,0) AS available
    FROM invoices i LEFT JOIN credits cr ON cr.client_id=i.client_id
    ${showClients ? 'LEFT JOIN clients c ON c.id=i.client_id' : ''}
    WHERE i.status IN ('sent','partially_paid','overdue') ${invoiceId ? 'AND i.id=?' : ''}
    ORDER BY i.due_date,i.invoice_number
  `).all(...(invoiceId ? [invoiceId] : []));
  const banks = canDeposit ? db.prepare('SELECT id,name FROM bank_accounts WHERE is_active=1 ORDER BY name').all() : [];
  res.json({ invoices, banks });
});

const payment = z.object({
  invoice_id:z.string().min(1),amount:z.number().finite().nonnegative(),credit:z.number().finite().nonnegative(),date,
  expectedDue:z.number().finite().nonnegative().optional(),
  method:z.enum(['bank_transfer','card','cash','cheque','paypal','other']),reference:z.string(),notes:z.string(),bank:z.string().nullish(),
});

router.post('/receive',requirePermission('payments','write'),requirePermission('invoices','write'),async (req:AuthRequest,res) => {
  const input = payment.safeParse(req.body);
  if (!input.success) return void res.status(400).json({error:'Check the date, method and amount.'});
  const p = input.data;
  const db = getDatabase();
  const userId = req.user!.id;
  if (p.bank && await getUserPermission(userId,'banking') !== 'write') return void res.sendStatus(403);
  const apply = db.transaction(() => {
    const inv = db.prepare('SELECT * FROM invoices WHERE id=?').get(p.invoice_id) as Invoice;
    if (!inv || !['sent','overdue','partially_paid'].includes(inv.status)) throw new Error('This invoice is no longer open.');
    const cash = round(p.amount);
    const credit = round(p.credit);
    const due = Math.max(0, round(inv.total-inv.amount_paid));
    if (p.expectedDue !== undefined && round(p.expectedDue) !== due) {
      throw new Error('Another payment changed the balance. Reopen the receipt to review it.');
    }
    if (cash+credit <= 0 || credit > due) throw new Error('Check the amount and credit applied.');
    let remaining = credit;
    const sources = db.prepare(`SELECT * FROM invoices WHERE client_id=? AND status='paid' AND amount_paid>total ORDER BY issue_date,id`).all(inv.client_id) as Invoice[];
    for (const source of sources) {
      if (remaining <= 0) break;
      const used = Math.min(remaining,round(source.amount_paid-source.total));
      db.prepare('UPDATE invoices SET amount_paid=round(amount_paid-?,2) WHERE id=?').run(used,source.id);
      remaining = round(remaining-used);
    }
    if (remaining > 0) throw new Error('Available credit changed. Reopen the receipt to review it.');
    function record(amount:number,method:string,reference:string) {
      const id = randomUUID();
      db.prepare('INSERT INTO payments(id,invoice_id,amount,date,method,reference,notes,created_by,bank_account_id) VALUES(?,?,?,?,?,?,?,?,?)')
        .run(id,inv.id,amount,p.date,method,reference,p.notes,userId,method==='credit' ? null : p.bank || null);
      logActivity({table:'payments',action:'created',entityId:id,entityName:reference || inv.invoice_number,userId,oldValues:null,newValues:{invoice_id:inv.id,amount,method}});
    }
    if (credit) record(credit,'credit','Client credit applied');
    if (cash) record(cash,p.method,p.reference);
    if (cash && p.bank && !db.prepare('UPDATE bank_accounts SET current_balance=round(current_balance+?,2) WHERE id=? AND is_active=1').run(cash,p.bank).changes) {
      throw new Error('Choose an active bank account.');
    }
    const amount_paid = round(inv.amount_paid + credit + cash);
    const status = amount_paid >= inv.total ? 'paid' : 'partially_paid';
    db.prepare(`UPDATE invoices SET amount_paid=?,status=?,updated_at=datetime('now') WHERE id=?`).run(amount_paid,status,inv.id);
    logActivity({table:'invoices',action:'updated',entityId:inv.id,entityName:inv.invoice_number,userId,oldValues:inv,newValues:{...inv,status,amount_paid}});
  });
  try { apply.immediate();res.json({success:true}); }
  catch (err) { res.status(409).json({error:(err as Error).message}); }
});

const purchaseInput = z.object({
  id:z.string().optional(),date,description:z.string().trim().min(1),vendor_id:z.string().nullish(),
  vendor_name:z.string().nullish(),bank_account_id:z.string().nullish(),payment_method:z.string().nullish(),
  total:z.number().positive(),tax_amount:z.number().nonnegative(),receipt_url:z.string().nullish(),
  reference:z.string().nullish(),notes:z.string().nullish(),
  allocations:z.array(z.object({
    type:z.enum(['general','job_expense','inventory_restock']),amount:z.number().positive(),
    description:z.string().nullish(),item_id:z.string().nullish(),job_id:z.string().nullish(),
    quantity:z.number().nullish(),
  })).min(1),
});

router.post('/purchase',requirePermission('purchases','write'),async(req:AuthRequest,res)=>{
  const input = purchaseInput.safeParse(req.body);
  if (!input.success) return void res.status(400).json({error:'Enter a description, valid date and positive amounts.'});
  const p = input.data;
  const db = getDatabase();
  const user = req.user!.id;
  const id = p.id || randomUUID();
  const total = round(p.total);
  const amount = round(total-round(p.tax_amount));
  if (amount<=0 || p.allocations.some(a=>round(a.amount)<=0) || round(p.allocations.reduce((sum,a)=>sum+round(a.amount),0))!==total) {
    return void res.status(400).json({error:'Check the tax and allocate the full payment.'});
  }
  const canBank = await getUserPermission(user,'banking')==='write';
  const canStock = await getUserPermission(user,'inventory')==='write';
  const canExpense = await getUserPermission(user,'expenses')==='write' && await getUserPermission(user,'jobs')!=='none';
  const apply = db.transaction(()=>{
    const before = db.prepare('SELECT * FROM purchases WHERE id=?').get(id) as {total:number;bank_account_id:string};
    if (p.id && !before) throw new Error('Purchase not found.');
    if (before && db.prepare('SELECT 1 FROM bank_transactions WHERE matched_purchase_id=? AND is_reconciled=1').get(id)) {
      throw new Error('Undo the statement match before editing this purchase.');
    }
    const bank = before ? before.bank_account_id : p.bank_account_id || null;
    const delta = round(total-(before?.total || 0));
    if (bank && delta && (!canBank || !db.prepare('UPDATE bank_accounts SET current_balance=round(current_balance-?,2) WHERE id=? AND is_active=1').run(delta,bank).changes)) {
      throw new Error('Choose an active bank account you can update.');
    }
    const items = new Set<string>();
    if (before) {
      const existing = db.prepare('SELECT job_id,item_id,quantity FROM purchase_allocations WHERE purchase_id=?').all(id) as {job_id:string;item_id:string;quantity:number}[];
      for (const a of existing) {
        if (a.item_id) {
          if (!canStock) throw new Error('Inventory access is required.');
          db.prepare('UPDATE items SET current_stock=current_stock-? WHERE id=?').run(a.quantity,a.item_id);
          items.add(a.item_id);
        }
      }
      const jobs = existing.filter(a=>a.job_id).length;
      if (jobs && (!canExpense || db.prepare('DELETE FROM expenses WHERE purchase_id=?').run(id).changes!==jobs)) {
        throw new Error('The original job costs cannot be replaced. Check linked expenses.');
      }
      db.prepare("DELETE FROM inventory_movements WHERE reference=? AND movement_type='purchase'").run(`Purchase ${id}`);
      db.prepare('DELETE FROM purchase_allocations WHERE purchase_id=?').run(id);
    }
    db.prepare(`INSERT INTO purchases(id,date,description,vendor_id,vendor_name,amount,tax_amount,total,bank_account_id,payment_method,reference,notes,receipt_url,created_by)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET date=excluded.date,description=excluded.description,
      vendor_id=excluded.vendor_id,vendor_name=excluded.vendor_name,amount=excluded.amount,tax_amount=excluded.tax_amount,
      total=excluded.total,payment_method=excluded.payment_method,reference=excluded.reference,notes=excluded.notes,receipt_url=excluded.receipt_url`)
      .run(id,p.date,p.description,p.vendor_id || null,p.vendor_name || null,amount,round(p.tax_amount),total,bank,p.payment_method || null,
        p.reference || null,p.notes || null,p.receipt_url || null,user);
    const insert = db.prepare(`INSERT INTO purchase_allocations(id,purchase_id,allocation_type,amount,quantity,description,item_id,job_id)
      VALUES(?,?,?,?,?,?,?,?)`);
    let grossAllocated = 0;
    for (const a of p.allocations) {
      const stock = a.type==='inventory_restock';
      const expense = a.type==='job_expense';
      if (stock && (!canStock || !a.item_id || !(a.quantity>0))) throw new Error('Choose an inventory item and a positive quantity.');
      if (expense && (!canExpense || !a.job_id)) throw new Error('Choose a job for each expense.');
      insert.run(randomUUID(),id,a.type,round(a.amount),stock?a.quantity:null,a.description || null,stock?a.item_id:null,expense?a.job_id:null);
      // Round cumulative shares to avoid a negative final line on small split payments.
      const previousNet = round(amount*grossAllocated/total);
      grossAllocated = round(grossAllocated+round(a.amount));
      const net = round(round(amount*grossAllocated/total)-previousNet);
      if (stock) {
        db.prepare('UPDATE items SET current_stock=coalesce(current_stock,0)+? WHERE id=?').run(a.quantity,a.item_id);
        db.prepare(`INSERT INTO inventory_movements(id,item_id,movement_type,quantity,unit_cost,movement_date,reference,notes,created_by)
          VALUES(?,?,'purchase',?,?,?,?,?,?)`).run(randomUUID(),a.item_id,a.quantity,net/a.quantity,p.date,`Purchase ${id}`,p.description,user);
        items.add(a.item_id);
      } else if (expense) {
        db.prepare(`INSERT INTO expenses(id,purchase_id,job_id,vendor_id,date,amount,description,category,is_billable,receipt_url,user_id)
          VALUES(?,?,?,?,?,?,?,'Purchase',0,?,?)`).run(randomUUID(),id,a.job_id,p.vendor_id || null,p.date,net,a.description || p.description,p.receipt_url || null,user);
      }
    }
    for (const item of items) {
      const previous = db.prepare('SELECT unit_cost,current_stock FROM items WHERE id=?').get(item) as {unit_cost:number;current_stock:number};
      if (previous.current_stock < -1e-8) throw new Error('This stock has already been used. Check the replacement quantity.');
      const latest = db.prepare(`SELECT sum(unit_cost*quantity)/sum(quantity) AS cost FROM
        (SELECT unit_cost,quantity FROM inventory_movements WHERE item_id=? AND movement_type='purchase'
         ORDER BY movement_date DESC,created_at DESC,rowid DESC LIMIT 5)`).get(item) as {cost:number};
      if (latest.cost==null || previous.unit_cost===round(latest.cost)) continue;
      const cost = round(latest.cost);
      db.prepare('UPDATE items SET unit_cost=? WHERE id=?').run(cost,item);
      db.prepare(`INSERT INTO item_price_history(id,item_id,old_unit_cost,new_unit_cost,changed_by,reason)
        VALUES(?,?,?,?,?,?)`).run(randomUUID(),item,previous.unit_cost,cost,user,`Purchase: ${p.description}`);
    }
    logActivity({table:'purchases',action:before?'updated':'created',entityId:id,entityName:p.description,userId:user,
      oldValues:before || null,newValues:db.prepare('SELECT * FROM purchases WHERE id=?').get(id)});
  });
  try { apply();res.json({id}); }
  catch(err) { res.status(409).json({error:(err as Error).message}); }
});

export default router;
