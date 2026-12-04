import { Hono } from 'hono';
import { can, storedPermissions } from '../shared/permissions';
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
} from './core';
import { decryptSecret, encryptSecret, secretHint } from './hub/crypto';

// Per-site integrations (courier, accounting, anything an external provider
// needs). Deliberately vendor-agnostic: a row says who the provider is, what it
// is allowed to do and whether it is configured. Nothing here guesses an API.
//
// Secrets are write-only. They are stored AES-GCM encrypted, never returned —
// not in this API, not in the CMS payload, not in the public content API. The
// caller only learns the provider is configured and the last four characters.

export const PROVIDERS = ['saga', 'awb', 'oblio', 'custom'] as const;
export type Provider = (typeof PROVIDERS)[number];

export const STATUSES = ['inactive', 'configured', 'active', 'error'] as const;
export type IntegrationStatus = (typeof STATUSES)[number];

// A capability is a dotted verb (`invoices.issue`, `awb.create`). No free text,
// so a dashboard can branch on it without parsing prose.
const CAPABILITY = /^[a-z][a-z0-9_.-]{1,63}$/;
const MAX_CAPABILITIES = 24;
const MAX_CONFIG_BYTES = 8_192;
const MAX_SECRET_BYTES = 4_096;

type Row = {
  id: string;
  site_id: string;
  provider: string;
  label: string;
  status: string;
  capabilities: string;
  config: string;
  secret_cipher: string | null;
  secret_hint: string;
  last_error: string | null;
  updated_at: number;
};

const readList = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value
        .filter((item): item is string => typeof item === 'string')
        .filter((item) => CAPABILITY.test(item)),
    ),
  ].slice(0, MAX_CAPABILITIES);
};

// `config` is public by definition (endpoints, series, environment). Anything
// that looks like a credential is refused there, so a secret cannot leak in by
// being pasted into the wrong field.
const SECRETISH = /(secret|token|password|passwd|api[_-]?key|private[_-]?key|auth)/i;
function readConfig(value: unknown): Record<string, string> {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value))
    fail(400, 'Configurația trebuie să fie un obiect.');
  const out: Record<string, string> = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!/^[a-z][a-z0-9_]{0,39}$/i.test(key))
      fail(400, `Cheie de configurare invalidă: ${key.slice(0, 40)}.`);
    if (SECRETISH.test(key))
      fail(
        400,
        `„${key}” pare un secret. Secretele se trimit în câmpul „secret”, nu în configurație.`,
      );
    if (typeof raw === 'string' && raw.length <= 512) out[key] = raw;
    else if (typeof raw === 'number' || typeof raw === 'boolean')
      out[key] = String(raw);
    else fail(400, `Valoare de configurare invalidă pentru „${key}”.`);
  }
  const size = new TextEncoder().encode(JSON.stringify(out)).length;
  if (size > MAX_CONFIG_BYTES) fail(413, 'Configurația este prea mare.');
  return out;
}

// What a dashboard sees: never the cipher, never a secret, only its tail.
const view = (row: Row) => ({
  provider: row.provider,
  label: row.label,
  status: row.status,
  capabilities: (() => {
    try {
      const parsed: unknown = JSON.parse(row.capabilities);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  })(),
  config: (() => {
    try {
      const parsed: unknown = JSON.parse(row.config);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  })(),
  // „configured” is all a UI needs; the hint is the last four characters so an
  // operator can tell two keys apart without seeing either.
  secret: row.secret_cipher
    ? { configured: true, hint: row.secret_hint }
    : { configured: false, hint: '' },
  last_error: row.last_error,
  updated_at: row.updated_at,
});

const providerOf = (value: string): Provider => {
  const provider = value.toLowerCase();
  if (!(PROVIDERS as readonly string[]).includes(provider))
    fail(400, 'Furnizor necunoscut.');
  return provider as Provider;
};

// Same rule as the rest of the API: the UI may hide the tab, but this refuses.
// An agency session runs as the site's administrator account, so it passes
// exactly like the owner would, on this site only.
const require = (c: Ctx) => {
  if (!can(storedPermissions(c.get('user').permissions), 'integrations'))
    fail(403, 'Nu ai permisiunea necesară pentru această acțiune.');
};

export const integrations = new Hono<Bindings>();

integrations.get('/integrations', async (c) => {
  // Reading the list is already a privilege: it names the providers, their
  // endpoints and their status. A viewer has no business seeing them.
  require(c);
  const site = c.get('tenant')!.id;
  const rows = await all<Row>(
    c.env,
    'SELECT * FROM site_integrations WHERE site_id=? ORDER BY provider',
    site,
  );
  return c.json({
    providers: PROVIDERS,
    statuses: STATUSES,
    integrations: rows.map(view),
  });
});

integrations.put('/integrations/:provider', async (c) => {
  require(c);
  const site = c.get('tenant')!.id,
    provider = providerOf(c.req.param('provider')),
    body = await json(c, 16_384);
  const label =
    typeof body.label === 'string'
      ? body.label.replace(/\s+/g, ' ').trim().slice(0, 80)
      : '';
  const capabilities = readList(body.capabilities),
    config = readConfig(body.config);
  const status = (() => {
    if (body.status === undefined) return undefined;
    const value = String(body.status);
    if (!(STATUSES as readonly string[]).includes(value))
      fail(400, 'Stare de integrare invalidă.');
    return value as IntegrationStatus;
  })();

  const existing = await stmt(
    c.env,
    'SELECT * FROM site_integrations WHERE site_id=? AND provider=?',
    site,
    provider,
  ).first<Row>();

  // A new secret replaces the old one; `secret: null` clears it. Omitting the
  // field keeps the stored secret, which is what a dashboard does when it only
  // edits the label.
  let cipher = existing?.secret_cipher ?? null,
    hint = existing?.secret_hint ?? '',
    secretChanged = false;
  if ('secret' in body) {
    if (body.secret === null || body.secret === '') {
      cipher = null;
      hint = '';
      secretChanged = Boolean(existing?.secret_cipher);
    } else if (typeof body.secret === 'string') {
      if (body.secret.length > MAX_SECRET_BYTES)
        fail(413, 'Secretul este prea lung.');
      if (body.secret.length < 8)
        fail(400, 'Secretul este prea scurt (minim 8 caractere).');
      const secret = c.env.VLLORA_MASTER_SECRET;
      if (!secret)
        return fail(503, 'VLLORA_MASTER_SECRET lipsește; secretele nu pot fi criptate.');
      cipher = await encryptSecret(secret, body.secret);
      hint = secretHint(body.secret);
      secretChanged = true;
    } else fail(400, 'Secret invalid.');
  }

  // „configured” is derived, not claimed: a row with a secret is configured even
  // if the caller forgot to say so, and a row without one cannot be activated.
  const nextStatus: IntegrationStatus =
    status ??
    (cipher
      ? existing?.status === 'error'
        ? 'error'
        : 'configured'
      : 'inactive');
  if ((nextStatus === 'active' || nextStatus === 'configured') && !cipher)
    fail(409, 'Integrarea nu poate fi activă fără un secret configurat.');

  const now = Date.now(),
    id = existing?.id ?? `int_${random(12)}`;
  const actor = c.get('actor') || c.get('user').id;
  await c.env.DB.batch([
    existing
      ? stmt(
          c.env,
          `UPDATE site_integrations
           SET label=?, status=?, capabilities=?, config=?, secret_cipher=?, secret_hint=?, last_error=?, updated_at=?
           WHERE id=? AND site_id=?`,
          label,
          nextStatus,
          JSON.stringify(capabilities),
          JSON.stringify(config),
          cipher,
          hint,
          nextStatus === 'error' ? existing.last_error : null,
          now,
          id,
          site,
        )
      : stmt(
          c.env,
          `INSERT INTO site_integrations
           (id,site_id,provider,label,status,capabilities,config,secret_cipher,secret_hint,last_error,updated_at)
           VALUES(?,?,?,?,?,?,?,?,?,NULL,?)`,
          id,
          site,
          provider,
          label,
          nextStatus,
          JSON.stringify(capabilities),
          JSON.stringify(config),
          cipher,
          hint,
          now,
        ),
    audit(
      c.env,
      secretChanged
        ? 'integration_secret_changed'
        : existing
          ? 'integration_updated'
          : 'integration_created',
      actor,
      site,
      c.get('agency') ? c.get('actor') : c.get('user').username,
      provider,
    ),
  ]);
  const row = required(
    await stmt(c.env, 'SELECT * FROM site_integrations WHERE id=?', id).first<Row>(),
  );
  return c.json({ integration: view(row) }, existing ? 200 : 201);
});

integrations.delete('/integrations/:provider', async (c) => {
  require(c);
  const site = c.get('tenant')!.id,
    provider = providerOf(c.req.param('provider')),
    actor = c.get('actor') || c.get('user').id;
  const existing = await stmt(
    c.env,
    'SELECT id FROM site_integrations WHERE site_id=? AND provider=?',
    site,
    provider,
  ).first<{ id: string }>();
  if (!existing) return fail(404, 'Integrarea nu există.');
  await c.env.DB.batch([
    stmt(c.env, 'DELETE FROM site_integrations WHERE id=? AND site_id=?', existing.id, site),
    audit(c.env, 'integration_removed', actor, site, provider),
  ]);
  return c.json({ ok: true });
});

// Reading back the secret is an explicit, audited operation — for the operator
// who has to paste it into the provider's dashboard. It is never part of a list
// response and never available to a client account.
integrations.post('/integrations/:provider/secret', async (c) => {
  if (!c.get('agency'))
    return fail(
      403,
      'Secretul se poate citi doar dintr-o sesiune de agenție.',
    );
  const site = c.get('tenant')!.id,
    provider = providerOf(c.req.param('provider'));
  const row = required(
    await stmt(
      c.env,
      'SELECT * FROM site_integrations WHERE site_id=? AND provider=?',
      site,
      provider,
    ).first<Row>(),
  );
  if (!row.secret_cipher) return fail(404, 'Integrarea nu are un secret salvat.');
  const secret = c.env.VLLORA_MASTER_SECRET;
  if (!secret) return fail(503, 'VLLORA_MASTER_SECRET lipsește.');
  const value = await decryptSecret(secret, row.secret_cipher);
  if (value === null)
    return fail(
      409,
      'Secretul nu poate fi decriptat cu cheia curentă. Reintrodu-l.',
    );
  await audit(
    c.env,
    'integration_secret_revealed',
    c.get('actor') || c.get('user').id,
    site,
    provider,
  ).run();
  return c.json({ secret: value });
});

// Operating an integration without knowing its API would be a guess, so the
// endpoint exists and says so honestly instead of pretending to run something.
integrations.post('/integrations/:provider/test', async (c) => {
  require(c);
  const site = c.get('tenant')!.id,
    provider = providerOf(c.req.param('provider'));
  const row = required(
    await stmt(
      c.env,
      'SELECT * FROM site_integrations WHERE site_id=? AND provider=?',
      site,
      provider,
    ).first<Row>(),
  );
  await audit(
    c.env,
    'integration_test_started',
    c.get('actor') || c.get('user').id,
    site,
    provider,
  ).run();
  return c.json(
    {
      provider,
      status: row.status,
      tested: false,
      reason:
        'Furnizorul nu are încă un modul de verificare. Integrarea este salvată, dar nu a fost apelată.',
    },
    501,
  );
});
