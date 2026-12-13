import { Router, Response } from 'express';
import { z } from 'zod';
import { getDatabase, queryOne } from '../db/database.js';
import { authMiddleware, AuthRequest, requirePermission } from '../middleware/auth.js';
import { logActivity } from '../utils/activityLogger.js';
import { sendInvoiceEmail, sendInviteEmail, escapeHtml } from '../utils/email.js';
import { gatherInvoiceData, makeCurrencyFormatter, type InvoiceData } from '../utils/invoicePdf.js';
import { formatDisplayDate } from '../utils/dates.js';

const router = Router();
const emailAddress = z.string().trim().email();

/** Outcome of attempting to email a single invoice. */
interface InvoiceSendOutcome {
  ok: boolean;
  /** Invoice number when known, else the requested id (for the failure list). */
  invoiceNumber: string;
  recipientEmail?: string;
  reason?: string;
}

function renderInvoiceEmail(data: InvoiceData): string {
  const { invoice, client, lines, company, companyDisplayName, displayAbn, taxDisplayName, paymentDetails } = data;
  const formatCurrency = makeCurrencyFormatter(company);
  const dateLocale = /^[a-z]{2}(-[A-Z]{2})?$/.test(company?.currency_locale || '')
    ? company.currency_locale
    : 'en-AU';
  const formatDate = (date: string) => date ? formatDisplayDate(date, dateLocale) : '—';

  return `
<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; font-size: 14px; line-height: 1.5; padding: 20px; max-width: 800px; margin: 0 auto;">
  <div style="display: flex; justify-content: space-between; margin-bottom: 40px;">
    <div>
      <div style="font-size: 18px; font-weight: 700;">${escapeHtml(companyDisplayName)}</div>
      <div style="font-size: 12px; color: #666; margin-top: 8px;">
        ${escapeHtml(company?.address || '')}<br>
        ${company?.email ? `Email: ${escapeHtml(company.email)}` : ''}<br>
        ${company?.phone ? `Phone: ${escapeHtml(company.phone)}` : ''}<br>
        ${displayAbn ? `ABN: ${escapeHtml(displayAbn)}` : ''}
      </div>
    </div>
    <div style="text-align: right;">
      <div style="font-size: 32px; font-weight: 700; color: #1a1a1a;">INVOICE</div>
      <div style="font-size: 14px; color: #666; margin-top: 4px;">${escapeHtml(invoice.invoice_number)}</div>
    </div>
  </div>

  <div style="display: flex; justify-content: space-between; margin-bottom: 40px; padding: 20px; background: #f8f9fa; border-radius: 8px;">
    <div>
      <div style="font-size: 12px; color: #666; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 4px;">Bill To</div>
      <div style="font-weight: 600;">${escapeHtml(client?.name || 'Client')}</div>
      <div style="color: #666; white-space: pre-line;">${escapeHtml(client?.billing_address || '')}</div>
    </div>
    <div>
      <div style="font-size: 12px; color: #666; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 4px;">Issue Date</div>
      <div style="font-weight: 600;">${formatDate(invoice.issue_date)}</div>
    </div>
    <div>
      <div style="font-size: 12px; color: #666; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 4px;">Due Date</div>
      <div style="font-weight: 600;">${formatDate(invoice.due_date)}</div>
    </div>
  </div>

  <table style="width: 100%; border-collapse: collapse; margin-bottom: 30px;">
    <thead>
      <tr>
        <th style="text-align: left; padding: 12px; border-bottom: 2px solid #1a1a1a; font-size: 12px; text-transform: uppercase; letter-spacing: 0.5px; width: 50%;">Description</th>
        <th style="text-align: left; padding: 12px; border-bottom: 2px solid #1a1a1a; font-size: 12px; text-transform: uppercase; letter-spacing: 0.5px;">Qty</th>
        <th style="text-align: left; padding: 12px; border-bottom: 2px solid #1a1a1a; font-size: 12px; text-transform: uppercase; letter-spacing: 0.5px;">Unit Price</th>
        <th style="text-align: left; padding: 12px; border-bottom: 2px solid #1a1a1a; font-size: 12px; text-transform: uppercase; letter-spacing: 0.5px;">${escapeHtml(taxDisplayName)}</th>
        <th style="text-align: right; padding: 12px; border-bottom: 2px solid #1a1a1a; font-size: 12px; text-transform: uppercase; letter-spacing: 0.5px;">Total</th>
      </tr>
    </thead>
    <tbody>
      ${lines.map(line => `
        <tr>
          <td style="padding: 12px; border-bottom: 1px solid #eee;">${escapeHtml(line.description)}</td>
          <td style="padding: 12px; border-bottom: 1px solid #eee;">${escapeHtml(line.quantity)}</td>
          <td style="padding: 12px; border-bottom: 1px solid #eee;">${formatCurrency(line.unit_price)}</td>
          <td style="padding: 12px; border-bottom: 1px solid #eee;">${escapeHtml(line.tax_rate ?? 0)}%</td>
          <td style="text-align: right; padding: 12px; border-bottom: 1px solid #eee;">${formatCurrency(line.line_total)}</td>
        </tr>
      `).join('')}
    </tbody>
  </table>

  <div style="display: flex; justify-content: flex-end;">
    <div style="width: 280px;">
      <div style="display: flex; justify-content: space-between; padding: 8px 0;">
        <span>Subtotal</span>
        <span>${formatCurrency(invoice.subtotal)}</span>
      </div>
      <div style="display: flex; justify-content: space-between; padding: 8px 0;">
        <span>${escapeHtml(taxDisplayName)}</span>
        <span>${formatCurrency(invoice.tax_total)}</span>
      </div>
      <div style="display: flex; justify-content: space-between; border-top: 2px solid #1a1a1a; font-size: 18px; font-weight: 700; margin-top: 8px; padding-top: 16px;">
        <span>Total</span>
        <span>${formatCurrency(invoice.total)}</span>
      </div>
      ${
        invoice.amount_paid > 0
          ? `
      <div style="display: flex; justify-content: space-between; padding: 8px 0;">
        <span>Amount Paid</span>
        <span>${formatCurrency(invoice.amount_paid)}</span>
      </div>
      `
          : ''
      }
      <div style="display: flex; justify-content: space-between; font-weight: 600; padding: 8px 0;">
        <span>Balance Due</span>
        <span>${formatCurrency(Math.max(0, invoice.total - (invoice.amount_paid || 0)))}</span>
      </div>
    </div>
  </div>

  ${paymentDetails ? `
  <div style="margin-top: 20px;">
    <strong>Payment details</strong><br>
    ${escapeHtml(paymentDetails).replace(/\r?\n/g, '<br>')}
  </div>
  ` : ''}
  ${invoice.terms ? `<p style="white-space: pre-line;">${escapeHtml(invoice.terms)}</p>` : ''}
  ${invoice.notes ? `
  <div style="margin-top: 40px; padding: 20px; background: #f8f9fa; border-radius: 8px;">
    <div style="font-size: 12px; color: #666; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 8px;">Notes</div>
    <div style="white-space: pre-line;">${escapeHtml(invoice.notes)}</div>
  </div>
  `
      : ''
  }
</div>
  `;
}

async function sendInvoiceById(
  invoiceId: string,
  userId: string,
  options: { recipientEmail?: string; message?: string; reminder?: boolean } = {},
): Promise<InvoiceSendOutcome> {
  let invoiceNumber = invoiceId;
  let recipientEmail: string;
  try {
    const data = gatherInvoiceData(invoiceId);
    if (!data) return { ok: false, invoiceNumber, reason: 'invoice not found' };

    invoiceNumber = data.invoice.invoice_number;
    if (['void', 'written_off'].includes(data.invoice.status)) {
      return { ok: false, invoiceNumber, reason: 'invoice is closed' };
    }
    const address = options.recipientEmail ?? data.client?.contact_email?.trim();
    if (!address) return { ok: false, invoiceNumber, reason: 'no client email' };
    const recipient = emailAddress.safeParse(address);
    if (!recipient.success) return { ok: false, invoiceNumber, reason: 'invalid client email' };
    recipientEmail = recipient.data;

    const result = await sendInvoiceEmail(
      recipientEmail, invoiceNumber, renderInvoiceEmail(data), data.companyDisplayName, options.message, options.reminder,
    );
    if (!result.success) {
      return { ok: false, invoiceNumber, reason: result.error || 'failed to send' };
    }
  } catch (error) {
    console.error('Failed to email invoice:', error);
    return { ok: false, invoiceNumber, reason: 'failed to send' };
  }

  // Read the latest status after SMTP returns so a concurrent payment or
  // closing action is never overwritten by the draft-to-sent transition.
  try {
    const db = getDatabase();
    const recordDelivery = db.transaction(() => {
      const before = db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId) as InvoiceData['invoice'];
      if (!before) return;
      let after = before;
      if (before.status === 'draft') {
        after = db.prepare(`
          UPDATE invoices SET status = 'sent', updated_at = datetime('now') WHERE id = ? RETURNING *
        `).get(invoiceId);
      }
      logActivity({
        table: 'invoices', action: 'updated', entityId: invoiceId, entityName: invoiceNumber, userId,
        oldValues: before, newValues: { ...after, emailed_to: recipientEmail, reminder: options.reminder ?? false },
      });
    });
    recordDelivery.immediate();
  } catch (error) {
    // SMTP has already accepted the email. Reporting it as unsent could cause a duplicate.
    console.error(`Email delivered for invoice ${invoiceNumber} but status or activity could not be saved:`, error);
  }

  return { ok: true, invoiceNumber, recipientEmail };
}

// Send a single invoice via email (recipient supplied by the caller).
router.post('/send-invoice', authMiddleware, requirePermission('invoices', 'write'), async (req: AuthRequest, res: Response) => {
  const { invoiceId, recipientEmail, message, reminder } = req.body ?? {};

  if (typeof invoiceId !== 'string' || !invoiceId) {
    res.status(400).json({ error: 'Invoice ID is required' });
    return;
  }

  if (!recipientEmail) {
    res.status(400).json({ error: 'Recipient email is required' });
    return;
  }

  const recipient = emailAddress.safeParse(recipientEmail);
  if (!recipient.success || (message !== undefined && typeof message !== 'string') ||
    (reminder !== undefined && typeof reminder !== 'boolean')) {
    res.status(400).json({ error: 'Enter a valid recipient, message and reminder option' });
    return;
  }
  const outcome = await sendInvoiceById(invoiceId, req.user!.id, { recipientEmail: recipient.data, message, reminder });
  if (outcome.ok) {
    res.json({ success: true, message: `Invoice sent to ${outcome.recipientEmail}` });
    return;
  }
  if (outcome.reason === 'invoice not found') {
    res.status(404).json({ error: 'Invoice not found' });
    return;
  }
  if (outcome.reason === 'invoice is closed') {
    res.status(409).json({ error: 'This invoice is closed.' });
    return;
  }
  res.status(500).json({ error: outcome.reason || 'Failed to send email' });
});

// Send many invoices in one request; the server loops so the client makes a
// single round-trip and SMTP pacing stays server-side. Recipients are
// resolved per invoice from its client. Always 200 with a per-invoice summary.
router.post('/send-invoices', authMiddleware, requirePermission('invoices', 'write'), async (req: AuthRequest, res: Response) => {
  const { invoiceIds } = req.body ?? {};
  if (
    !Array.isArray(invoiceIds) ||
    invoiceIds.length === 0 ||
    invoiceIds.length > 100 ||
    !invoiceIds.every((id) => typeof id === 'string' && id.length > 0)
  ) {
    res.status(400).json({ error: 'invoiceIds must be a non-empty array of at most 100 invoice ids' });
    return;
  }

  let sent = 0;
  const failures: { invoiceNumber: string; reason: string }[] = [];
  const attempted = new Map<string, InvoiceSendOutcome>();
  for (const invoiceId of invoiceIds) {
    const previous = attempted.get(invoiceId);
    if (previous) {
      failures.push({ invoiceNumber: previous.invoiceNumber, reason: 'duplicate invoice in request' });
      continue;
    }
    const outcome = await sendInvoiceById(invoiceId, req.user!.id);
    attempted.set(invoiceId, outcome);
    if (outcome.ok) {
      sent += 1;
    } else {
      failures.push({ invoiceNumber: outcome.invoiceNumber, reason: outcome.reason || 'failed to send' });
    }
  }

  res.json({ sent, failed: failures.length, total: invoiceIds.length, failures });
});

// Send team invite via email
router.post('/send-invite', authMiddleware, async (req: AuthRequest, res: Response) => {
  const requireWrite = requirePermission('team', 'write');
  await requireWrite(req, res, async () => {
    const { email, inviteUrl } = req.body ?? {};

    if (!email) {
      res.status(400).json({ error: 'Email is required' });
      return;
    }

    const company = queryOne<any>('SELECT name FROM company_settings LIMIT 1').data;
    const companyName = company?.name || 'WattleDesk';

    // Get inviter name
    const inviterName = req.user?.full_name || req.user?.email || 'Team Admin';

    // Build signup URL: prefer the caller-supplied invite link (carries the
    // invite token so the recipient can actually accept it), falling back to
    // a token-less signup page if none was given.
    const origin = process.env.APP_URL || 'http://localhost:8080';
    const signupUrl = (typeof inviteUrl === 'string' && inviteUrl) ? inviteUrl : `${origin}/signup`;

    const result = await sendInviteEmail(email, inviterName, companyName, signupUrl);

    if (!result.success) {
      res.status(500).json({ error: result.error || 'Failed to send email' });
      return;
    }

    res.json({ success: true, message: `Invitation sent to ${email}` });
  });
});

export default router;
