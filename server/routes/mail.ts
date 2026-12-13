import { Router, Response } from 'express';
import { execute, queryAll, queryOne } from '../db/database.js';
import { logActivity } from '../utils/activityLogger.js';
import { authMiddleware, AuthRequest, requirePermission } from '../middleware/auth.js';
import { sendInvoiceEmail } from '../utils/email.js';
import { escapeHtml, invoiceIssuer } from '../utils/invoice.js';

const router = Router();

// Send invoice via email
router.post('/send-invoice', authMiddleware, async (req: AuthRequest, res: Response) => {
  const requireRead = requirePermission('invoices', 'write');
  await requireRead(req, res, async () => {
    const { invoiceId, recipientEmail } = req.body;

    if (!invoiceId) {
      res.status(400).json({ error: 'Invoice ID is required' });
      return;
    }

    if (!recipientEmail) {
      res.status(400).json({ error: 'Recipient email is required' });
      return;
    }

    // Get invoice
    const invoiceResult = queryOne<any>('SELECT * FROM invoices WHERE id = ?', [invoiceId]);
    if (invoiceResult.error || !invoiceResult.data) {
      res.status(404).json({ error: 'Invoice not found' });
      return;
    }

    const invoice = invoiceResult.data;
    const client = invoice.client_id
      ? queryOne<any>('SELECT * FROM clients WHERE id = ?', [invoice.client_id]).data
      : null;
    if (['void','written_off'].includes(invoice.status)) return void res.status(409).json({error:'This invoice is closed.'});
    const {companyDisplayName,displayAbn,paymentDetailsHtml} = invoiceIssuer(invoice.job_id);

    const lines = queryAll<any>(
      'SELECT * FROM invoice_lines WHERE invoice_id = ? ORDER BY sort_order',
      [invoiceId]
    ).data || [];
    const company = queryOne<any>('SELECT * FROM company_settings LIMIT 1').data || {};

    // Get the default tax name from tax_rates or use "GST" as fallback
    const linesArray = Array.isArray(lines) ? lines : [lines];
    const defaultTaxRate = company?.default_tax_rate_id
      ? queryOne<any>('SELECT name FROM tax_rates WHERE id = ?', [company.default_tax_rate_id]).data
      : null;
    const taxDisplayName = escapeHtml(linesArray[0]?.tax_name || defaultTaxRate?.name || 'GST');

    const formatCurrency = (amount: number) =>
      new Intl.NumberFormat(company.currency_locale || 'en-AU', { style: 'currency', currency: company.currency || 'AUD' }).format(amount);

    const formatDate = (date: string) =>
      new Date(date).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' });

    // Generate invoice HTML
    const invoiceHtml = `
<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; font-size: 14px; line-height: 1.5; padding: 20px; max-width: 800px; margin: 0 auto;">
  <div style="display: flex; justify-content: space-between; margin-bottom: 40px;">
    <div>
      <div style="font-size: 18px; font-weight: 700;">${escapeHtml(companyDisplayName)}</div>
      <div style="font-size: 12px; color: #666; margin-top: 8px;">
        ${escapeHtml(company.address)}<br>
        ${company.email ? `Email: ${escapeHtml(company.email)}` : ''}<br>
        ${company.phone ? `Phone: ${escapeHtml(company.phone)}` : ''}<br>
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
      <div style="color: #666; white-space: pre-line;">${escapeHtml(client?.billing_address)}</div>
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
        <th style="text-align: left; padding: 12px; border-bottom: 2px solid #1a1a1a; font-size: 12px; text-transform: uppercase; letter-spacing: 0.5px;">${taxDisplayName}</th>
        <th style="text-align: right; padding: 12px; border-bottom: 2px solid #1a1a1a; font-size: 12px; text-transform: uppercase; letter-spacing: 0.5px;">Total</th>
      </tr>
    </thead>
    <tbody>
      ${Array.isArray(lines)
        ? lines
            .map(
              (line: any) => `
        <tr>
          <td style="padding: 12px; border-bottom: 1px solid #eee;">${escapeHtml(line.description)}</td>
          <td style="padding: 12px; border-bottom: 1px solid #eee;">${Number(line.quantity)}</td>
          <td style="padding: 12px; border-bottom: 1px solid #eee;">${formatCurrency(line.unit_price)}</td>
          <td style="padding: 12px; border-bottom: 1px solid #eee;">${Number(line.tax_rate || 0)}%</td>
          <td style="text-align: right; padding: 12px; border-bottom: 1px solid #eee;">${formatCurrency(line.line_total)}</td>
        </tr>
      `
            )
            .join('')
        : ''}
    </tbody>
  </table>

  <div style="display: flex; justify-content: flex-end;">
    <div style="width: 280px;">
      <div style="display: flex; justify-content: space-between; padding: 8px 0;">
        <span>Subtotal</span>
        <span>${formatCurrency(invoice.subtotal)}</span>
      </div>
      <div style="display: flex; justify-content: space-between; padding: 8px 0;">
        <span>${taxDisplayName}</span>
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

  ${paymentDetailsHtml}
  ${invoice.terms ? `<p>${escapeHtml(invoice.terms)}</p>` : ''}
  ${
    invoice.notes
      ? `
  <div style="margin-top: 40px; padding: 20px; background: #f8f9fa; border-radius: 8px;">
    <div style="font-size: 12px; color: #666; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 8px;">Notes</div>
    <div>${escapeHtml(invoice.notes)}</div>
  </div>
  `
      : ''
  }
</div>
    `;

    // Send email
    const result = await sendInvoiceEmail(
      recipientEmail,
      invoice.invoice_number,
      invoiceHtml,
      companyDisplayName,
      req.body.message,
      Boolean(req.body.reminder)
    );

    if (!result.success) {
      res.status(500).json({ error: result.error || 'Failed to send email' });
      return;
    }

    if (invoice.status === 'draft') {
      execute("UPDATE invoices SET status='sent' WHERE id=? AND status='draft'", [invoiceId]);
    }
    logActivity({ table:'invoices',action:'updated',entityId:invoiceId,entityName:invoice.invoice_number,userId:req.user!.id,
      oldValues:invoice,newValues:{...invoice,status:invoice.status==='draft'?'sent':invoice.status,emailed_to:recipientEmail} });
    res.json({ success: true, message: `Invoice sent to ${recipientEmail}` });
  });
});

router.post('/send-invite', (_req,res)=>res.redirect(307,'/api/auth/invite'));

export default router;
