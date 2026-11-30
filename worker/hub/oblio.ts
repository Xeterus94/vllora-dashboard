import type { Env } from '../core';

// Minimal Oblio.eu client (no SDK, only fetch + Web Crypto). Two calls:
//   1. POST /api/authorize/token  (OAuth 2.0 client_credentials style)
//   2. POST /api/docs/invoice     (issue) then GET the document's PDF link
// Everything is done on the agency's Oblio account (VLLORA_OBLIO_*), so the
// invoices appear in the agency's own Oblio / SAGA export.

const PROD = 'https://www.oblio.eu';

const base = (env: Env) => env.VLLORA_OBLIO_API_URL || PROD;

const timeout = 12_000;

export type OblioConfig = {
  email: string;
  secret: string;
  cif: string;
  series: string;
};

export const oblioConfig = (env: Env): OblioConfig | null => {
  const email = env.VLLORA_OBLIO_EMAIL?.trim(),
    secret = env.VLLORA_OBLIO_SECRET?.trim(),
    cif = env.VLLORA_OBLIO_CIF?.trim();
  if (!email || !secret || !cif) return null;
  return { email, secret, cif, series: env.VLLORA_OBLIO_SERIES?.trim() || 'FCT' };
};

type Token = { value: string; expires_at: number };
// The token lasts an hour on Oblio's side; keeping it for 50 minutes avoids a
// token request for every invoice while staying well inside the window.
const cache = new Map<string, Token>();

async function accessToken(env: Env, config: OblioConfig): Promise<string> {
  const cacheKey = `${config.email}|${config.cif}`;
  const hit = cache.get(cacheKey);
  if (hit && hit.expires_at > Date.now()) return hit.value;
  const response = await fetch(`${base(env)}/api/authorize/token`, {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(timeout),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: config.email,
      client_secret: config.secret,
    }),
  });
  const text = await response.text();
  if (!response.ok)
    throw new Error(`oblio_token_${response.status}: ${text.slice(0, 200)}`);
  let data: { access_token?: string; expires_in?: string | number };
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('oblio_token_invalid');
  }
  if (!data.access_token) throw new Error('oblio_token_missing');
  const seconds = Math.min(Number(data.expires_in) || 3600, 3000);
  cache.set(cacheKey, {
    value: data.access_token,
    expires_at: Date.now() + (seconds - 600) * 1000,
  });
  return data.access_token;
}

export type InvoiceProduct = {
  name: string;
  price: number;
  quantity?: number;
  vatPercentage?: number;
  description?: string;
};

export type IssueInput = {
  client: {
    name: string;
    cif?: string | null;
    rc?: string | null;
    address?: string | null;
    email?: string | null;
    contact?: string | null;
  };
  products: InvoiceProduct[];
  // Deterministic per (client, month): Oblio refuses the same key twice, which
  // is what stops a double click from issuing two invoices.
  idempotencyKey: string;
  issueDate?: string;
  dueDate?: string;
  mentions?: string;
};

export type IssueResult = {
  series: string;
  number: string;
  link: string;
  // null when Oblio did not return a downloadable file; the hub then stores a
  // reference-only invoice instead of pretending a PDF exists.
  pdf: Uint8Array | null;
};

const isoDay = (value?: string) =>
  value && /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? value
    : new Date().toISOString().slice(0, 10);

// Oblio's PDF link is a tokenised public file. We copy it into R2 so the agency
// keeps the document even if the link is rotated, and so the hub can serve it
// from its own origin without leaking the Oblio token in a URL to the browser.
async function downloadPdf(env: Env, link: string): Promise<Uint8Array | null> {
  try {
    const response = await fetch(link, {
      redirect: 'follow',
      signal: AbortSignal.timeout(timeout),
      headers: { Accept: 'application/pdf' },
    });
    if (!response.ok) return null;
    const type = response.headers.get('content-type') || '';
    const bytes = new Uint8Array(await response.arrayBuffer());
    // Guard against storing an HTML login page as if it were the invoice.
    if (!bytes.length || bytes.length > 8 * 1024 * 1024) return null;
    const magic = new TextDecoder().decode(bytes.slice(0, 5));
    if (magic !== '%PDF-' && !type.includes('pdf')) return null;
    return bytes;
  } catch {
    return null;
  }
}

export async function issueInvoice(
  env: Env,
  config: OblioConfig,
  input: IssueInput,
): Promise<IssueResult> {
  const token = await accessToken(env, config);
  const issueDate = isoDay(input.issueDate),
    dueDate = isoDay(input.dueDate ?? issueDate);
  const payload = {
    cif: config.cif,
    client: {
      name: input.client.name,
      cif: input.client.cif || '',
      rc: input.client.rc || '',
      address: input.client.address || '',
      email: input.client.email || '',
      contact: input.client.contact || '',
      country: 'Romania',
      save: 0,
    },
    issueDate,
    dueDate,
    seriesName: config.series,
    language: 'RO',
    precision: 2,
    currency: 'RON',
    idempotencyKey: input.idempotencyKey,
    products: input.products.map((product) => ({
      name: product.name.slice(0, 120),
      description: (product.description || '').slice(0, 240),
      price: product.price,
      measuringUnit: 'buc',
      currency: 'RON',
      vatName: 'Normala',
      vatPercentage: product.vatPercentage ?? 21,
      vatIncluded: true,
      quantity: product.quantity ?? 1,
      productType: 'Serviciu',
    })),
    mentions: (input.mentions || '').slice(0, 240),
  };
  const response = await fetch(`${base(env)}/api/docs/invoice`, {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(timeout),
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const text = await response.text();
  if (!response.ok)
    throw new Error(`oblio_invoice_${response.status}: ${text.slice(0, 300)}`);
  let data: {
    data?: { seriesName?: string; number?: string; link?: string };
    statusMessage?: string;
  };
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('oblio_invoice_invalid');
  }
  const doc = data.data;
  if (!doc?.number) throw new Error('oblio_invoice_missing_number');
  const series = doc.seriesName || config.series,
    number = String(doc.number),
    link = doc.link || '';
  return {
    series,
    number,
    link,
    pdf: link ? await downloadPdf(env, link) : null,
  };
}

// Marking an invoice paid in Oblio keeps the SAGA export consistent with the
// hub: otherwise the agency would have paid invoices in the dashboard and
// unpaid ones in accounting.
export async function collectInvoice(
  env: Env,
  config: OblioConfig,
  series: string,
  number: string,
  documentNumber: string,
) {
  const token = await accessToken(env, config);
  const response = await fetch(`${base(env)}/api/docs/invoice/collect`, {
    method: 'PUT',
    redirect: 'manual',
    signal: AbortSignal.timeout(timeout),
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      cif: config.cif,
      seriesName: series,
      number,
      'collect[type]': 'Ordin de plata',
      'collect[documentNumber]': documentNumber,
    }),
  });
  if (!response.ok)
    throw new Error(`oblio_collect_${response.status}`);
  return true;
}

