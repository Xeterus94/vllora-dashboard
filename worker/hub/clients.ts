import { Hono } from 'hono';
import {
  all,
  audit,
  fail,
  hash,
  json,
  random,
  required,
  stmt,
  text,
  validHost,
  type Bindings,
  type Ctx,
} from '../core';
import {
  isClientStatus,
  isProjectType,
  licensePrefix,
  pingWindowMs,
  type ClientStatus,
  type HubClient,
  type HubTenant,
  type ProjectType,
} from '../../shared/hub';
import { certificateReport } from '../routes';
import { requireHub } from './auth';
import { decryptLicense, encryptLicense, licenseHint } from './crypto';
import { linkClient, provisionClient } from './interop';

type Row = {
  id: string;
  company_name: string;
  cui: string | null;
  reg_com: string | null;
  address: string | null;
  contact_name: string | null;
  contact_email: string | null;
  store_domain: string;
  project_type: ProjectType;
  license_key: string;
  license_hint: string;
  monthly_fee: number;
  billing_day: number;
  status: ClientStatus;
  site_id: string | null;
  site_status: 'active' | 'suspended' | 'deleting' | null;
  last_ping: number | null;
  created_at: number;
};

const select = `SELECT c.*,s.status AS site_status FROM clients c
LEFT JOIN sites s ON s.id=c.site_id`;

export function clientView(row: Row): HubClient {
  return {
    id: row.id,
    company_name: row.company_name,
    cui: row.cui,
    reg_com: row.reg_com,
    address: row.address,
    contact_name: row.contact_name,
    contact_email: row.contact_email,
    store_domain: row.store_domain,
    site_id: row.site_id,
    site_status:
      !row.site_id || !row.site_status || row.site_status === 'deleting'
        ? 'missing'
        : row.site_status,
    project_type: row.project_type,
    license_hint: row.license_hint || '',
    monthly_fee: row.monthly_fee,
    billing_day: row.billing_day,
    status: row.status,
    last_ping: row.last_ping,
    created_at: row.created_at,
  };
}

export const clientById = async (c: Ctx, id: string) =>
  (await stmt(c.env, `${select} WHERE c.id=?`, id).first<Row>()) ?? null;

const optional = (value: unknown, max: number, label: string) => {
  if (value === undefined || value === null || value === '') return null;
  return text(value, max, label);
};

const emailShape = (value: string | null) => {
  if (value === null) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))
    return fail(400, 'Adresa de email a contactului nu este validă.');
  return value.toLowerCase();
};

const money = (value: unknown) => {
  const amount = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(amount) || amount < 0 || amount > 1_000_000)
    return fail(400, 'Tarif lunar invalid.');
  // Store bani-exact-ish: two decimals, never a float artefact.
  return Math.round(amount * 100) / 100;
};

const billingDay = (value: unknown) => {
  const day = typeof value === 'number' ? value : Number(value ?? 1);
  if (!Number.isInteger(day) || day < 1 || day > 28)
    return fail(
      400,
      'Ziua de facturare trebuie să fie între 1 și 28, ca să existe în orice lună.',
    );
  return day;
};

// A licence is generated here and shown to the operator; only its digest is
// stored, so a database leak does not hand out working licences.
const newLicense = () => `${licensePrefix}${random(16)}`;

const domainOf = (value: unknown) => {
  const host = validHost(typeof value === 'string' ? value.trim() : '');
  if (!host) return fail(400, 'Domeniul magazinului nu este valid.');
  return host;
};

export const hubClients = new Hono<Bindings>();

hubClients.get('/clients', async (c) => {
  await requireHub(c);
  const rows = await all<Row>(
    c.env,
    `${select} ORDER BY c.status='active' DESC,c.company_name COLLATE NOCASE`,
  );
  return c.json({
    clients: rows.map(clientView),
    // Connected = pinged within the window. A client that never pinged is not
    // counted as disconnected, otherwise every new record looks broken.
    ping_window_ms: pingWindowMs,
  });
});

// The control-plane table wants the tenant (portal site) state next to the
// commercial one, plus the TLS state Cloudflare reports. That check is a live
// call per domain, so it is a separate endpoint the table fills in when it
// scrolls into view; the list itself must stay one query.
hubClients.get('/tenants', async (c) => {
  await requireHub(c);
  const rows = await all<Row>(
    c.env,
    `${select} ORDER BY c.status='active' DESC,c.company_name COLLATE NOCASE`,
  );
  const tenants: HubTenant[] = rows.map((row) => ({
    ...clientView(row),
    // Only a managed zone can answer; an unmanaged one is "unknown", never
    // "insecure", so a domain moved to another DNS provider is not an alert.
    ssl_active: null,
  }));
  if (c.env.CF_API_TOKEN && c.env.CF_ACCOUNT_ID) {
    const reports = await Promise.all(
      tenants.map(async (tenant) => {
        try {
          const report = await certificateReport(c.env, tenant.store_domain);
          return report.state === 'active'
            ? true
            : report.state === 'expiring' || report.state === 'expired'
              ? false
              : null;
        } catch {
          return null;
        }
      }),
    );
    reports.forEach((value, index) => {
      tenants[index].ssl_active = value;
    });
  }
  return c.json({ tenants, ping_window_ms: pingWindowMs });
});

hubClients.post('/clients', async (c) => {
  const session = await requireHub(c);
  const b = await json(c, 8192);
  const company = text(b.company_name, 160, 'Nume firmă');
  const domain = domainOf(b.store_domain);
  const type = b.project_type ?? 'booking';
  if (!isProjectType(type)) return fail(400, 'Tip de proiect invalid.');
  const contactEmail = emailShape(
    optional(b.contact_email, 254, 'Email contact'),
  );
  const fee = money(b.monthly_fee ?? 0);
  const day = billingDay(b.billing_day);
  const id = `cli_${random(12)}`,
    license = newLicense(),
    licenseDigest = await hash(license),
    sealed = await encryptLicense(c.env.VLLORA_MASTER_SECRET || '', license);
  // A client record may own an existing portal tenant with the same domain, but
  // it never creates one: provisioning a site stays a portal action.
  const site = await stmt(
    c.env,
    "SELECT id FROM sites WHERE domain=? AND status!='deleting'",
    domain,
  ).first<{ id: string }>();
  try {
    await c.env.DB.batch([
      stmt(
        c.env,
        `INSERT INTO clients(id,company_name,cui,reg_com,address,contact_name,contact_email,store_domain,project_type,license_key,license_hash,license_hint,monthly_fee,billing_day,status,site_id,created_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        id,
        company,
        optional(b.cui, 24, 'CUI'),
        optional(b.reg_com, 40, 'Reg. Com.'),
        optional(b.address, 240, 'Adresă'),
        optional(b.contact_name, 120, 'Persoană de contact'),
        contactEmail,
        domain,
        type,
        sealed,
        licenseDigest,
        licenseHint(license),
        fee,
        day,
        'active',
        site?.id ?? null,
        Date.now(),
      ),
      audit(c.env, 'hub_client_created', session.email, site?.id ?? null),
    ]);
  } catch (err) {
    if (String(err).includes('UNIQUE'))
      return fail(409, 'Există deja un client cu acest domeniu.');
    throw err;
  }
  return c.json(
    {
      client: clientView(required(await clientById(c, id))),
      // Shown once, at creation: the operator copies it into the site's env.
      license_key: license,
    },
    201,
  );
});

hubClients.patch('/clients/:id', async (c) => {
  const id = c.req.param('id'),
    existing = required(await clientById(c, id), 'Clientul nu există.'),
    b = await json(c, 8192),
    sets: string[] = [],
    values: (string | number | null)[] = [];
  const push = (column: string, value: string | number | null) => {
    sets.push(`${column}=?`);
    values.push(value);
  };
  if (b.company_name !== undefined)
    push('company_name', text(b.company_name, 160, 'Nume firmă'));
  if (b.store_domain !== undefined) {
    const domain = domainOf(b.store_domain);
    if (domain !== existing.store_domain) {
      // The licence and the SSO link are domain-scoped, so moving a client to a
      // new domain is a deliberate operation, not a side effect of an edit.
      return fail(
        400,
        'Domeniul nu se poate schimba după creare. Creează un client nou pentru alt domeniu.',
      );
    }
  }
  for (const [column, max, label] of [
    ['cui', 24, 'CUI'],
    ['reg_com', 40, 'Reg. Com.'],
    ['address', 240, 'Adresă'],
    ['contact_name', 120, 'Persoană de contact'],
  ] as const)
    if (b[column] !== undefined)
      push(column, optional(b[column], max, label));
  if (b.contact_email !== undefined)
    push(
      'contact_email',
      emailShape(optional(b.contact_email, 254, 'Email contact')),
    );
  if (b.project_type !== undefined) {
    if (!isProjectType(b.project_type))
      return fail(400, 'Tip de proiect invalid.');
    push('project_type', b.project_type);
  }
  if (b.monthly_fee !== undefined) push('monthly_fee', money(b.monthly_fee));
  if (b.billing_day !== undefined)
    push('billing_day', billingDay(b.billing_day));
  if (!sets.length) return fail(400, 'Nimic de actualizat.');
  const session = await requireHub(c);
  await stmt(
    c.env,
    `UPDATE clients SET ${sets.join(',')} WHERE id=?`,
    ...values,
    id,
  ).run();
  await audit(c.env, 'hub_client_updated', session.email, existing.site_id).run();
  return c.json({ client: clientView(required(await clientById(c, id))) });
});

// Kill-switch. Suspending a client must stop its public store, not just mark a
// row: both the licence check and the tenant portal read this flag.
hubClients.post('/clients/:id/status', async (c) => {
  const session = await requireHub(c);
  const id = c.req.param('id'),
    b = await json(c, 4096);
  if (!isClientStatus(b.status))
    return fail(400, 'Stare invalidă: alege active sau suspended.');
  const client = required(await clientById(c, id), 'Clientul nu există.');
  const status: ClientStatus = b.status;
  await c.env.DB.batch([
    stmt(c.env, 'UPDATE clients SET status=? WHERE id=?', status, id),
    // The portal tenant follows the licence, so /admin closes too.
    ...(client.site_id
      ? [
          stmt(
            c.env,
            "UPDATE sites SET status=?,suspended_at=? WHERE id=? AND status!='deleting'",
            status === 'suspended' ? 'suspended' : 'active',
            status === 'suspended' ? Date.now() : null,
            client.site_id,
          ),
        ]
      : []),
    audit(
      c.env,
      status === 'suspended' ? 'hub_client_suspended' : 'hub_client_resumed',
      session.email,
      client.site_id,
    ),
  ]);
  return c.json({ client: clientView(required(await clientById(c, id))) });
});

// Deleting a client removes the commercial record. The portal tenant is a real
// site with its own content, so it is not touched: it has to be deleted in the
// master dashboard, where the media and routes are cleaned up as well.
hubClients.delete('/clients/:id', async (c) => {
  const session = await requireHub(c);
  const id = c.req.param('id');
  const client = required(await clientById(c, id), 'Clientul nu există.');
  // Invoices are kept for accounting; they are detached from the client row by
  // ON DELETE CASCADE, so a client with history cannot be removed silently.
  const [history] = await all<{ n: number }>(
    c.env,
    'SELECT COUNT(*) AS n FROM agency_invoices WHERE client_id=?',
    id,
  );
  if ((history?.n ?? 0) > 0)
    return fail(
      409,
      'Clientul are facturi emise și nu poate fi șters: suspendă-l (kill-switch) ca să păstrezi istoricul.',
    );
  await c.env.DB.batch([
    stmt(c.env, 'DELETE FROM clients WHERE id=?', id),
    audit(c.env, 'hub_client_deleted', session.email, client.site_id),
  ]);
  return c.body(null, 204);
});

// Re-issuing a licence revokes the old one immediately: the lookup is by digest.
hubClients.post('/clients/:id/license', async (c) => {
  const session = await requireHub(c);
  const id = c.req.param('id');
  required(await clientById(c, id), 'Clientul nu există.');
  const license = newLicense();
  await c.env.DB.batch([
    stmt(
      c.env,
      'UPDATE clients SET license_key=?,license_hash=?,license_hint=?,last_ping=NULL WHERE id=?',
      await encryptLicense(c.env.VLLORA_MASTER_SECRET || '', license),
      await hash(license),
      licenseHint(license),
      id,
    ),
    audit(c.env, 'hub_license_rotated', session.email, null),
  ]);
  return c.json({ client: clientView(required(await clientById(c, id))), license_key: license });
});

// Provisioning is the only way a hub client gets a portal tenant. It is
// idempotent: an existing site for the same domain is linked, not duplicated.
hubClients.post('/clients/:id/provision', async (c) => {
  const session = await requireHub(c);
  const id = c.req.param('id');
  required(await clientById(c, id), 'Clientul nu există.');
  const result = await provisionClient(c, id, session.email);
  if (result.status === 'missing') return fail(404, 'Clientul nu există.');
  return c.json({
    provisioned: result.status,
    site_id: result.site_id,
    client: clientView(required(await clientById(c, id))),
  });
});

hubClients.post('/clients/:id/link', async (c) => {
  await requireHub(c);
  const id = c.req.param('id');
  required(await clientById(c, id), 'Clientul nu există.');
  const result = await linkClient(c, id);
  if (result.status === 'no_site')
    return fail(
      409,
      'Nu există încă un site în portal pentru acest domeniu. Folosește „Creează site în portal”.',
    );
  return c.json({
    linked: result.status === 'linked',
    client: clientView(required(await clientById(c, id))),
  });
});

// The full licence is returned only on demand and only to the operator; the list
// endpoint exposes just the last four characters.
hubClients.get('/clients/:id/license', async (c) => {
  const session = await requireHub(c);
  const client = required(
    await clientById(c, c.req.param('id')),
    'Clientul nu există.',
  );
  const license = await decryptLicense(
    c.env.VLLORA_MASTER_SECRET || '',
    client.license_key,
  );
  if (!license)
    return fail(
      409,
      'Licența nu poate fi descifrată: VLLORA_MASTER_SECRET s-a schimbat. Rotește licența.',
    );
  await audit(c.env, 'hub_license_revealed', session.email, client.site_id).run();
  return c.json({ license_key: license });
});

hubClients.get('/overview', async (c) => {
  await requireHub(c);
  const now = Date.now();
  const [row] = await all<{
    mrr: number;
    active: number;
    suspended: number;
    disconnected: number;
  }>(
    c.env,
    `SELECT
      COALESCE(SUM(CASE WHEN status='active' THEN monthly_fee ELSE 0 END),0) AS mrr,
      COALESCE(SUM(status='active'),0) AS active,
      COALESCE(SUM(status='suspended'),0) AS suspended,
      COALESCE(SUM(status='active' AND last_ping IS NOT NULL AND last_ping<${now - pingWindowMs}),0) AS disconnected
    FROM clients`,
  );
  const [unpaid] = await all<{ total: number; n: number }>(
    c.env,
    "SELECT COALESCE(SUM(amount),0) AS total,COUNT(*) AS n FROM agency_invoices WHERE status='unpaid'",
  );
  const [alerts] = await all<{ n: number }>(
    c.env,
    'SELECT COUNT(*) AS n FROM store_alerts WHERE resolved=0',
  );
  return c.json({
    mrr: Math.round((row?.mrr ?? 0) * 100) / 100,
    active_clients: row?.active ?? 0,
    suspended_clients: row?.suspended ?? 0,
    disconnected: row?.disconnected ?? 0,
    unpaid_total: Math.round((unpaid?.total ?? 0) * 100) / 100,
    unpaid_count: unpaid?.n ?? 0,
    open_alerts: alerts?.n ?? 0,
    currency: 'RON',
  });
});
