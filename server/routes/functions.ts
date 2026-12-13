import { Router, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { getDatabase, queryOne } from '../db/database.js';
import { authMiddleware, AuthRequest, requirePermission } from '../middleware/auth.js';
import { logActivity } from '../utils/activityLogger.js';
import { allocateInvoiceNumber, allocateJobNumber } from '../utils/numbering.js';
import { generateInvoicePdf, generateInvoicesPdf } from '../utils/invoicePdf.js';
import { todayLocalDate, formatLocalDate } from '../utils/dates.js';

const router = Router();

router.post('/generate-invoice-pdf', authMiddleware, async (req: AuthRequest, res: Response) => {
  const requireRead = requirePermission('invoices', 'read');
  await requireRead(req, res, async () => {
    const { invoiceId } = req.body ?? {};
    if (typeof invoiceId !== 'string' || !invoiceId) {
      res.status(400).json({ error: 'Invoice ID is required' });
      return;
    }

    const invoiceResult = queryOne<{ invoice_number: string }>(
      'SELECT invoice_number FROM invoices WHERE id = ?',
      [invoiceId]
    );
    if (invoiceResult.error || !invoiceResult.data) {
      res.status(404).json({ error: 'Invoice not found' });
      return;
    }

    try {
      const pdf = await generateInvoicePdf(invoiceId);
      if (!pdf) {
        res.status(404).json({ error: 'Invoice not found' });
        return;
      }

      const filename = `${invoiceResult.data.invoice_number}.pdf`.replace(/[/\\]/g, '_');
      res.attachment(filename).type('pdf').send(pdf);
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to generate PDF' });
    }
  });
});

router.post('/generate-invoices-pdf', authMiddleware, async (req: AuthRequest, res: Response) => {
  const requireRead = requirePermission('invoices', 'read');
  await requireRead(req, res, async () => {
    const { invoiceIds } = req.body ?? {};
    if (
      !Array.isArray(invoiceIds) ||
      invoiceIds.length === 0 ||
      invoiceIds.length > 100 ||
      !invoiceIds.every(id => typeof id === 'string' && id.length > 0)
    ) {
      res.status(400).json({ error: 'invoiceIds must be a non-empty array of at most 100 invoice ids' });
      return;
    }

    try {
      const pdf = await generateInvoicesPdf(invoiceIds);
      if (!pdf) {
        res.status(404).json({ error: 'No matching invoices found' });
        return;
      }

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="invoices-${todayLocalDate()}.pdf"`);
      res.send(pdf);
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to generate PDF' });
    }
  });
});

function shiftMonths(value: string, months: number): string {
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(year, month - 1 + months, 1);
  const last = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  date.setDate(Math.min(day, last));
  return formatLocalDate(date);
}

function rentalInterval(frequency: string): number {
  if (frequency === 'quarterly') return 3;
  if (frequency === 'yearly') return 12;
  return 1;
}

const round = (amount: number) => Math.round((amount + Number.EPSILON) * 100) / 100;

router.post('/generate-job-invoices', authMiddleware, requirePermission('invoices', 'write'), (req: AuthRequest, res: Response) => {
  const db = getDatabase();
  const generate = db.transaction(() => {
    const today = new Date();
    const todayStr = formatLocalDate(today);

    const isDue = (row: { invoice_lead_days: number | null; next_invoice_date: string }) => {
      const cutoff = new Date(today);
      cutoff.setDate(cutoff.getDate() + (row.invoice_lead_days ?? 7));
      return row.next_invoice_date <= formatLocalDate(cutoff);
    };

    const jobsDueByRecurring = (db.prepare(`
      SELECT * FROM jobs
      WHERE is_recurring = 1 AND status = 'active' AND client_id IS NOT NULL AND next_invoice_date IS NOT NULL
    `).all() as any[]).filter(isDue);

    const jobAssetsDue = (db.prepare(`
      SELECT * FROM job_assets
      WHERE is_active = 1 AND next_invoice_date IS NOT NULL
        AND rental_start_date <= ? AND (rental_end_date IS NULL OR rental_end_date >= ?)
        AND job_id IN (SELECT id FROM jobs WHERE status = 'active' AND client_id IS NOT NULL)
    `).all(todayStr, todayStr) as any[]).filter(isDue);

    const jobIdsFromAssets = new Set(jobAssetsDue.map(ja => ja.job_id));
    const jobIdsFromRecurring = new Set(jobsDueByRecurring.map(j => j.id));
    const allJobIds = new Set([...jobIdsFromAssets, ...jobIdsFromRecurring]);

    if (allJobIds.size === 0) return { message: 'No job invoices to generate', count: 0 };

    const settings = db.prepare(
      'SELECT default_tax_rate, default_tax_rate_id, default_payment_terms FROM company_settings LIMIT 1'
    ).get() as any;
    const defaultTerms = settings?.default_payment_terms ?? 30;
    const defaultTax = settings?.default_tax_rate_id
      ? db.prepare('SELECT id, name, rate FROM tax_rates WHERE id = ?').get(settings.default_tax_rate_id) as any
      : null;
    const defaultTaxRate = defaultTax?.rate ?? settings?.default_tax_rate ?? 0;
    const defaultTaxRateId = defaultTax?.id || null;
    const defaultTaxName = defaultTax?.name || null;

    const invoicesCreated: string[] = [];
    const userId = req.user!.id;
    const findJob = db.prepare('SELECT * FROM jobs WHERE id = ?');
    const findClient = db.prepare('SELECT id, payment_terms FROM clients WHERE id = ?');
    const findAsset = db.prepare('SELECT name, asset_tag FROM assets WHERE id = ?');
    const findTimesheets = db.prepare(`
      SELECT t.* FROM timesheets t WHERE t.job_id = ? AND t.is_billable = 1
        AND NOT EXISTS (SELECT 1 FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
          WHERE l.timesheet_id = t.id AND i.status <> 'void')
    `);
    const findExpenses = db.prepare(`
      SELECT e.* FROM expenses e WHERE e.job_id = ? AND e.is_billable = 1
        AND NOT EXISTS (SELECT 1 FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
          WHERE l.expense_id = e.id AND i.status <> 'void')
    `);
    const insertInvoice = db.prepare(`
      INSERT INTO invoices (id, invoice_number, client_id, job_id, issue_date, due_date, status, subtotal, tax_total, total, notes, created_by)
      VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?)
    `);
    const insertLine = db.prepare(`
      INSERT INTO invoice_lines (id, invoice_id, description, quantity, unit, unit_price, line_total, tax_rate, tax_rate_id,
        tax_name, sort_order, timesheet_id, expense_id, job_asset_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const advanceJob = db.prepare('UPDATE jobs SET next_invoice_date = ? WHERE id = ?');
    const advanceRental = db.prepare('UPDATE job_assets SET next_invoice_date = ? WHERE id = ?');

    for (const jobId of allJobIds) {
      const job = findJob.get(jobId) as any;
      if (!job) continue;

      const client = findClient.get(job.client_id) as { id: string; payment_terms: number | null } | undefined;
      if (!client) continue;

      const lines: { description: string; quantity: number; unit: string; rate: number;
        timesheetId?: string; expenseId?: string; rentalId?: string }[] = [];
      if (jobIdsFromRecurring.has(jobId) && job.recurring_rate > 0) {
        lines.push({ description: `Recurring service fee - ${job.name}`, quantity: 1, unit: 'month', rate: job.recurring_rate });
      }

      const assetsForJob = jobAssetsDue.filter(asset => asset.job_id === jobId);
      for (const asset of assetsForJob) {
        const assetInfo = findAsset.get(asset.asset_id) as { name: string; asset_tag: string } | undefined;
        if (!assetInfo) continue;
        const periodStart = asset.billing_in_advance
          ? asset.next_invoice_date
          : shiftMonths(asset.next_invoice_date, -rentalInterval(asset.billing_frequency));
        const periodStr = new Date(periodStart).toLocaleDateString('en-AU', { month: 'short', year: 'numeric', timeZone: 'UTC' });
        lines.push({
          description: `Asset rental: ${assetInfo.name} (${assetInfo.asset_tag}) – ${periodStr}`,
          quantity: 1,
          unit: asset.billing_frequency || 'month',
          rate: asset.rental_rate,
          rentalId: asset.id,
        });
      }

      for (const ts of findTimesheets.all(jobId) as any[]) {
        lines.push({
          description: `${ts.description || 'Time'} (${ts.date})`,
          quantity: ts.hours,
          unit: 'hours',
          rate: ts.rate_override ?? job.hourly_rate ?? 0,
          timesheetId: ts.id,
        });
      }
      for (const expense of findExpenses.all(jobId) as any[]) {
        lines.push({ description: expense.description, quantity: 1, unit: 'each', rate: expense.amount, expenseId: expense.id });
      }
      if (lines.length === 0) continue;

      let subtotal = 0;
      let taxTotal = 0;
      const lineTotals = lines.map(line => {
        const base = round(line.quantity * line.rate);
        const tax = round(base * defaultTaxRate / 100);
        subtotal = round(subtotal + base);
        taxTotal = round(taxTotal + tax);
        return round(base + tax);
      });
      const total = round(subtotal + taxTotal);
      const dueDate = new Date(today);
      dueDate.setDate(dueDate.getDate() + (client.payment_terms ?? defaultTerms));
      const invoiceId = uuidv4();
      const invoiceNumber = allocateInvoiceNumber();
      insertInvoice.run(
        invoiceId, invoiceNumber, client.id, jobId, todayStr, formatLocalDate(dueDate), subtotal, taxTotal, total,
        `Invoice for ${job.name} (${job.job_number})`, userId,
      );
      lines.forEach((line, index) => {
        insertLine.run(
          uuidv4(), invoiceId, line.description, line.quantity, line.unit, line.rate, lineTotals[index], defaultTaxRate,
          defaultTaxRateId, defaultTaxName, index, line.timesheetId ?? null, line.expenseId ?? null, line.rentalId ?? null,
        );
      });

      if (jobIdsFromRecurring.has(jobId) && job.next_invoice_date) {
        advanceJob.run(shiftMonths(job.next_invoice_date, 1), jobId);
      }
      for (const asset of assetsForJob) {
        advanceRental.run(shiftMonths(asset.next_invoice_date, rentalInterval(asset.billing_frequency)), asset.id);
      }
      logActivity({
        table: 'invoices', action: 'created', entityId: invoiceId, entityName: invoiceNumber, userId,
        oldValues: null, newValues: { status: 'draft', total, job_id: jobId },
      });
      invoicesCreated.push(invoiceNumber);
    }

    return {
      message: `Generated ${invoicesCreated.length} draft invoices`,
      count: invoicesCreated.length,
      invoices: invoicesCreated,
    };
  });

  try {
    res.json(generate.immediate());
  } catch (error) {
    console.error('Failed to generate job invoices:', error);
    res.status(409).json({ error: 'No drafts saved. Check the invoice numbering and due jobs.' });
  }
});

router.post('/allocate-invoice-number', authMiddleware, async (req: AuthRequest, res: Response) => {
  const requireWrite = requirePermission('invoices', 'write');
  await requireWrite(req, res, async () => {
    const invoice_number = allocateInvoiceNumber();
    res.json({ invoice_number });
  });
});

router.post('/allocate-job-number', authMiddleware, async (req: AuthRequest, res: Response) => {
  const requireWrite = requirePermission('jobs', 'write');
  await requireWrite(req, res, async () => {
    const job_number = allocateJobNumber();
    res.json({ job_number });
  });
});

export default router;
