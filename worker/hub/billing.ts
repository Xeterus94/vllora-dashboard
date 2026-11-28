import { Hono } from 'hono';
import {
  all,
  audit,
  fail,
  json,
  random,
  required,
  stmt,
  type Bindings,
  type Ctx,
} from '../core';
import type { HubInvoice, InvoiceStatus } from '../../shared/hub';
import { requireHub } from './auth';
import { clientById } from './clients';
import {
  collectInvoice,
  issueInvoice,
  oblioConfig,
  type OblioConfig,
} from './oblio';

type InvoiceRow = {
  id: string;
  client_id: string;
  client_name: string;
  invoice_number: string;
  amount: number;
  status: InvoiceStatus;
  pdf_r2_key: string | null;
  oblio_series: string | null;
  oblio_number: string | null;
  oblio_url: string | null;
  issued_at: number;
};

const invoiceSelect = `SELECT i.*,c.company_name AS client_name FROM agency_invoices i
JOIN clients c ON c.id=i.client_id`;

const view = (row: InvoiceRow): HubInvoice => ({
  id: row.id,
  client_id: row.client_id,
  client_name: row.client_name,
  invoice_number: row.invoice_number,
  amount: row.amount,
  status: row.status,
  has_pdf: Boolean(row.pdf_r2_key),
  issued_at: row.issued_at,
  document_url: row.oblio_url,
});

const monthKey = (date = new Date()) =>
  `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;

export const invoiceRange = (date = new Date()) => {
  const start = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1),
    end = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
  return { start, end, label: monthKey(date) };
};

// A Resend send, best effort: the invoice is already in Oblio and in R2, so a
// mail failure must not roll back the billing. The operator sees the warning.
async function sendInvoiceEmail(c: Ctx, invoice: HubInvoice) {
  const key = c.env.VLLORA_RESEND_KEY,
    from = c.env.VLLORA_SENDER_EMAIL;
  if (!key || !from) return 'not_configured';
  const client = await clientById(c, invoice.client_id);
  const to = client?.contact_email;
  if (!to) return 'no_recipient';
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [to],
        subject: `Factura ${invoice.invoice_number} · Vllora Studio`,
        text: `Bună ziua,\n\nAtașat găsiți factura ${invoice.invoice_number} în valoare de ${invoice.amount.toFixed(2)} RON pentru mentenanța lunară a site-ului ${client?.store_domain ?? ''}.\n\nMulțumim,\nVllora Studio`,
      }),
    });
    return response.ok ? 'sent' : 'failed';
  } catch {
    return 'failed';
  }
}

const pdfKey = (clientId: string, number: string) =>
  `agency/${clientId}/invoices/${number.replace(/[^A-Za-z0-9-]/g, '_')}.pdf`;

export const hubBilling = new Hono<Bindings>();

hubBilling.get('/invoices', async (c) => {
  await requireHub(c);
  const rows = await all<InvoiceRow>(
    c.env,
    `${invoiceSelect} ORDER BY i.issued_at DESC LIMIT 200`,
  );
  return c.json({
    invoices: rows.map(view),
    oblio_configured: Boolean(oblioConfig(c.env)),
  });
});

// The monthly run: one invoice per active client that does not have an invoice
// for the current month yet. This is what the "Emite Factură Acum" button calls.
hubBilling.post('/invoices/run', async (c) => {
  const session = await requireHub(c);
  const config = oblioConfig(c.env);
  if (!config)
    return fail(
      503,
      'Oblio nu este configurat: lipsesc VLLORA_OBLIO_EMAIL, VLLORA_OBLIO_SECRET sau VLLORA_OBLIO_CIF.',
    );
  const body = await json(c, 4096).catch(() => ({}) as Record<string, unknown>);
  const onlyClient =
    typeof body.client_id === 'string' && body.client_id
      ? body.client_id
      : null;
  const { label } = invoiceRange();
  const clients = await all<{
    id: string;
    company_name: string;
    monthly_fee: number;
    store_domain: string;
  }>(
    c.env,
    `SELECT id,company_name,monthly_fee,store_domain FROM clients
     WHERE status='active' AND monthly_fee>0 ${onlyClient ? 'AND id=?' : ''}
     ORDER BY company_name COLLATE NOCASE`,
    ...(onlyClient ? [onlyClient] : []),
  );
  const issued: HubInvoice[] = [],
    skipped: { client_id: string; reason: string }[] = [],
    failed: { client_id: string; error: string }[] = [];
  for (const client of clients) {
    // One invoice per client per month: re-running the button is safe.
    const exists = await stmt(
      c.env,
      'SELECT id FROM agency_invoices WHERE client_id=? AND invoice_number LIKE ? LIMIT 1',
      client.id,
      `VLL-${label}-%`,
    ).first<{ id: string }>();
    if (exists) {
      skipped.push({ client_id: client.id, reason: 'already_invoiced' });
      continue;
    }
    try {
      issued.push(
        await issueForClient(c, session.email, config, client.id, label),
      );
    } catch (error) {
      failed.push({
        client_id: client.id,
        error:
          error instanceof Error
            ? error.message.slice(0, 200)
            : 'eroare necunoscută',
      });
    }
  }
  return c.json({ issued, skipped, failed, period: label });
});

async function issueForClient(
  c: Ctx,
  actor: string,
  config: OblioConfig,
  clientId: string,
  label: string,
): Promise<HubInvoice> {
  const client = required(await clientById(c, clientId), 'Clientul nu există.');
  const invoiceNumber = `VLL-${label}-${client.id.slice(-4).toUpperCase()}`;
  const result = await issueInvoice(c.env, config, {
    client: {
      name: client.company_name,
      cif: client.cui,
      rc: client.reg_com,
      address: client.address,
      email: client.contact_email,
      contact: client.contact_name,
    },
    products: [
      {
        name: 'Mentenanță lunară site',
        description: client.store_domain,
        price: client.monthly_fee,
        quantity: 1,
      },
    ],
    idempotencyKey: invoiceNumber,
    dueDate: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
    mentions: `Mentenanță ${label} · ${client.store_domain}`,
  });
  const id = `inv_${random(12)}`,
    key = result.pdf ? pdfKey(client.id, invoiceNumber) : null;
  if (key && result.pdf)
    await c.env.MEDIA.put(key, result.pdf, {
      httpMetadata: {
        contentType: 'application/pdf',
        contentDisposition: `attachment; filename="${invoiceNumber}.pdf"`,
      },
      customMetadata: { client_id: client.id, invoice: invoiceNumber },
    });
  await c.env.DB.batch([
    stmt(
      c.env,
      `INSERT INTO agency_invoices(id,client_id,invoice_number,amount,status,pdf_r2_key,oblio_series,oblio_number,oblio_url,issued_at)
       VALUES(?,?,?,?,'unpaid',?,?,?,?,?)`,
      id,
      client.id,
      invoiceNumber,
      client.monthly_fee,
      key,
      result.series,
      result.number,
      result.link || null,
      Date.now(),
    ),
    audit(c.env, 'hub_invoice_issued', actor, client.site_id),
  ]);
  const row = required(
    await stmt(c.env, `${invoiceSelect} WHERE i.id=?`, id).first<InvoiceRow>(),
  );
  const invoice = view(row);
  // Best effort: the invoice exists in Oblio and in R2 even if the mail fails.
  return { ...invoice, email: await sendInvoiceEmail(c, invoice) };
}

hubBilling.post('/invoices/:id/paid', async (c) => {
  const session = await requireHub(c);
  const id = c.req.param('id');
  const body = await json(c, 4096).catch(() => ({}) as Record<string, unknown>);
  const row = required(
    await stmt(c.env, `${invoiceSelect} WHERE i.id=?`, id).first<InvoiceRow>(),
    'Factura nu există.',
  );
  if (row.status === 'paid')
    return c.json({ invoice: view(row), oblio: 'already_paid' });
  // Accounting must follow the dashboard; if Oblio refuses, the operator has to
  // know, because a paid invoice there and an unpaid one in SAGA is worse than
  // an unpaid one everywhere.
  let oblio: string = 'not_configured';
  const config = oblioConfig(c.env);
  if (config && row.oblio_series && row.oblio_number) {
    try {
      await collectInvoice(
        c.env,
        config,
        row.oblio_series,
        row.oblio_number,
        typeof body.document_number === 'string' && body.document_number
          ? body.document_number.slice(0, 60)
          : `OP ${row.invoice_number}`,
      );
      oblio = 'collected';
    } catch (error) {
      return fail(
        502,
        `Factura nu a putut fi încasată în Oblio: ${error instanceof Error ? error.message : 'eroare'}`,
      );
    }
  }
  await c.env.DB.batch([
    stmt(
      c.env,
      "UPDATE agency_invoices SET status='paid',paid_at=? WHERE id=?",
      Date.now(),
      id,
    ),
    audit(c.env, 'hub_invoice_paid', session.email, null),
  ]);
  const saved = required(
    await stmt(c.env, `${invoiceSelect} WHERE i.id=?`, id).first<InvoiceRow>(),
  );
  return c.json({ invoice: view(saved), oblio });
});

// Served by the hub, never by a public media path: an agency invoice is not for
// the client's site to serve, and the key is not guessable but is still checked.
hubBilling.get('/invoices/:id/pdf', async (c) => {
  await requireHub(c);
  const row = required(
    await stmt(
      c.env,
      'SELECT id,pdf_r2_key,invoice_number,oblio_url FROM agency_invoices WHERE id=?',
      c.req.param('id'),
    ).first<{
      id: string;
      pdf_r2_key: string | null;
      invoice_number: string;
      oblio_url: string | null;
    }>(),
    'Factura nu există.',
  );
  if (row.pdf_r2_key) {
    const object = await c.env.MEDIA.get(row.pdf_r2_key);
    if (object)
      return new Response(object.body, {
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${row.invoice_number}.pdf"`,
          'Cache-Control': 'private, no-store',
        },
      });
  }
  // No stored copy: send the operator to the provider's document instead of
  // answering 404 for an invoice that really exists.
  if (row.oblio_url) return c.redirect(row.oblio_url, 302);
  return fail(404, 'Factura nu are PDF salvat.');
});
