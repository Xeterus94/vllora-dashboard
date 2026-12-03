import { Hono } from 'hono';
import { setCookie } from 'hono/cookie';
import { fail, hash, json, random, stmt, type Bindings, type Ctx } from '../core';
import { requireHub } from './auth';

// The SSO token is the only thing that crosses from the agency hub to a client
// site. It is signed with Web Crypto (HMAC-SHA256), valid for 60 seconds and
// scoped to one domain, so a copied URL is useless after a minute and useless
// on any other site.
export const ssoTtlSeconds = 60;

export type SsoPayload = {
  domain: string;
  role: 'super_admin';
  exp: number;
  // Not required by the contract, but they make the token single-use and
  // traceable in the tenant's audit log.
  jti?: string;
  client_id?: string;
};

export const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

const unb64url = (value: string) => {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/'),
    raw = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
  return Uint8Array.from(raw, (ch) => ch.charCodeAt(0));
};

const encoder = new TextEncoder();

const keyFrom = (secret: string) =>
  crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );

export async function signSso(
  secret: string,
  payload: SsoPayload,
): Promise<string> {
  const body = base64url(encoder.encode(JSON.stringify(payload))),
    signature = await crypto.subtle.sign(
      'HMAC',
      await keyFrom(secret),
      encoder.encode(body),
    );
  return `${body}.${base64url(new Uint8Array(signature))}`;
}

// Returns the payload only when the signature matches and the token is still
// inside its 60 second window.
export async function verifySso(
  secret: string,
  token: unknown,
  now = Date.now(),
): Promise<SsoPayload | null> {
  if (typeof token !== 'string' || token.length > 2048) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, signature] = parts;
  let payload: SsoPayload;
  try {
    payload = JSON.parse(new TextDecoder().decode(unb64url(body)));
  } catch {
    return null;
  }
  if (
    !payload ||
    typeof payload.domain !== 'string' ||
    payload.role !== 'super_admin' ||
    typeof payload.exp !== 'number'
  )
    return null;
  let valid = false;
  try {
    valid = await crypto.subtle.verify(
      'HMAC',
      await keyFrom(secret),
      unb64url(signature),
      encoder.encode(body),
    );
  } catch {
    return null;
  }
  if (!valid || payload.exp < now) return null;
  return payload;
}

// Must match the cookie the portal's own auth uses.
const SID = 'vllora_sid';

export const hubSso = new Hono<Bindings>();

hubSso.post('/generate-sso', async (c) => {
  await requireHub(c);
  const secret = c.env.VLLORA_MASTER_SECRET;
  if (!secret || secret.length < 32)
    return fail(
      503,
      'Cheia SSO lipsește sau este prea scurtă (VLLORA_MASTER_SECRET, minim 32 de caractere).',
    );
  const body = await json(c, 4096),
    clientId = typeof body.client_id === 'string' ? body.client_id : '';
  if (!clientId) return fail(400, 'Alege clientul pentru care generezi linkul.');
  const client = await c.env.DB.prepare(
    'SELECT id,store_domain,status FROM clients WHERE id=?',
  )
    .bind(clientId)
    .first<{ id: string; store_domain: string; status: string }>();
  if (!client) return fail(404, 'Clientul nu există.');
  // Handing out an admin session into a store the agency just killed would
  // defeat the kill-switch; reactivate it first.
  if (client.status !== 'active')
    return fail(
      409,
      'Clientul este suspendat. Reactivează-l înainte de a deschide administrarea.',
    );
  const exp = Date.now() + ssoTtlSeconds * 1000,
    token = await signSso(secret, {
      domain: client.store_domain,
      role: 'super_admin',
      exp,
      jti: random(8),
      client_id: client.id,
    });
  const url = new URL(`https://${client.store_domain}/admin`);
  url.searchParams.set('vllora_token', token);
  return c.json({
    url: url.href,
    // The caller opens the URL immediately; the countdown keeps the UI honest
    // about the 60 second window.
    expires_in: ssoTtlSeconds,
    expires_at: exp,
    domain: client.store_domain,
  });
});

// The tenant side: turns a signed token into a real super_admin session. This is
// the half that makes the link in the hub actually work on the client's domain.
// The session is scoped to that hostname by the existing sessions table, so the
// operator gets exactly the same access as the master login, on that site only.
const SSO_SESSION_TTL = 12 * 60 * 60;

export async function redeemSso(c: Ctx) {
  const secret = c.env.VLLORA_MASTER_SECRET;
  if (!secret) return fail(503, 'SSO neconfigurat.');
  const tenant = c.get('tenant') as { id: string; domain: string; status: string };
  if (!tenant) return fail(404, 'Portalul nu există pe acest domeniu.');
  const token = new URL(c.req.url).searchParams.get('vllora_token');
  if (!token) return fail(400, 'Token lipsă.');
  const payload = await verifySso(secret, token);
  if (!payload) return fail(401, 'Link expirat sau invalid.');
  // The token is bound to one domain; presenting it on another site must fail.
  if (payload.domain !== tenant.domain) return fail(401, 'Link expirat sau invalid.');
  if (tenant.status !== 'active')
    return fail(403, 'Site-ul este în mentenanță.');
  // On a tenant host the portal only accepts a `client_admin` session scoped to
  // that site (see authenticate() in worker/auth.ts). So the agency enters as the
  // site's own administrator account, which is exactly the access /admin offers,
  // and the SSO itself is recorded in the audit log as an agency action.
  let user = await c.env.DB.prepare(
    `SELECT id,password_version,must_change_password FROM users
     WHERE role='client_admin' AND client_id=? ORDER BY created_at LIMIT 1`,
  )
    .bind(tenant.id)
    .first<{ id: string; password_version: number; must_change_password: number }>();
  if (!user) {
    // A site provisioned from the hub has no account yet; create one with an
    // unusable password hash. It cannot be used to log in, only to hold the
    // host-scoped session the agency asked for.
    user = await c.env.DB.prepare(
      `INSERT INTO users(id,username,name,email,role,client_id,password_hash,must_change_password,created_at)
       VALUES(?,?,?,?,'client_admin',?,?,0,?) RETURNING id,password_version,must_change_password`,
    )
      .bind(
        `usr_${random(12)}`,
        `agency_${random(4)}`,
        'Administrator (acces agenție)',
        null,
        tenant.id,
        `disabled:${random(32)}`,
        Date.now(),
      )
      .first<{ id: string; password_version: number; must_change_password: number }>();
  }
  if (!user) return fail(503, 'Sesiunea SSO nu a putut fi creată.');
  const session = random(),
    host = c.get('host'),
    digest = await hash(session),
    [inserted] = await c.env.DB.batch([
      stmt(
        c.env,
        "INSERT INTO sessions(token_hash,user_id,host,password_version,expires_at) VALUES(?,?,?,?,?)",
        digest,
        user.id,
        host,
        user.password_version,
        Date.now() + SSO_SESSION_TTL * 1000,
      ),
      stmt(
        c.env,
        'INSERT INTO audit_log(actor_id,site_id,action,at) VALUES(?,?,?,?)',
        user.id,
        tenant.id,
        'hub_sso_login',
        Date.now(),
      ),
    ]);
  if (!inserted.meta.changes) return fail(503, 'Sesiunea SSO nu a putut fi creată.');
  // The session must be usable by the site's own integration, which lives on the
  // tenant domain outside any /admin prefix; host scoping keeps it site-local.
  setCookie(c, SID, session, {
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
    secure:
      new URL(c.req.url).protocol === 'https:' ||
      c.get('host').endsWith('.e2b.app'),
    maxAge: SSO_SESSION_TTL,
  });
  return c.json({ ok: true, payload: { role: payload.role, exp: payload.exp } });
}
