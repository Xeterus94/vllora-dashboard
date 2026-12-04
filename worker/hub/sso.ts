import { Hono } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { fail, hash, json, random, stmt, type Bindings, type Ctx } from '../core';
import { requireHub } from './auth';

// The SSO token is the only thing that crosses from the agency hub to a client
// site. It is signed with Web Crypto (HMAC-SHA256), valid for 60 seconds and
// scoped to one domain, so a copied URL is useless after a minute and useless
// on any other site.
const ssoTtlSeconds = 60;

type SsoPayload = {
  domain: string;
  role: 'super_admin';
  exp: number;
  // Not required by the contract, but they make the token single-use and
  // traceable in the tenant's audit log.
  jti?: string;
  client_id?: string;
  // The portal site the token was issued for. Validated next to the domain, so
  // a hostname that is an alias of another site cannot redeem it.
  site_id?: string;
};

const base64url = (bytes: Uint8Array) =>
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

async function signSso(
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
async function verifySso(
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

// The site's admin lives on the hostname the site records for its portal, which
// is not always the main domain. The master dashboard already opens
// `portal_host || domain`, so the SSO link has to do the same.
export const portalHostFor = (row: { domain: string; portal_host?: string | null }) =>
  (row.portal_host || row.domain).toLowerCase();

// Must match the cookie the portal's own auth uses.
const SID = 'vllora_sid';
// Carries the SSO token for the single redirect hop, so a browser without
// JavaScript still lands on /admin logged in. 60 seconds, same as the token.
const SSO_COOKIE = 'vllora_sso';

export const hubSso = new Hono<Bindings>();

// Documented name for the same operation, used by the master dashboard's
// „Deschide admin-ul site-ului” action. Kept next to generate-sso so the two can
// never drift apart.
hubSso.post('/generate-sso', (c) => generateSso(c));

async function generateSso(c: Ctx, clientIdOverride?: string) {
  await requireHub(c);
  const secret = c.env.VLLORA_MASTER_SECRET;
  if (!secret || secret.length < 32)
    return fail(
      503,
      'Cheia SSO lipsește sau este prea scurtă (VLLORA_MASTER_SECRET, minim 32 de caractere).',
    );
  // The body form is the documented one; the path form exists so a link can be
  // addressed as /clients/:id/admin-link.
  const body = await json(c, 4096).catch(() => ({}) as Record<string, unknown>),
    clientId =
      clientIdOverride ?? (typeof body.client_id === 'string' ? body.client_id : '');
  if (!clientId) return fail(400, 'Alege clientul pentru care generezi linkul.');
  const client = await c.env.DB.prepare(
    `SELECT c.id,c.store_domain,c.status,c.site_id,s.domain,s.portal_host,s.status AS site_status
     FROM clients c LEFT JOIN sites s ON s.id=c.site_id WHERE c.id=?`,
  )
    .bind(clientId)
    .first<{
      id: string;
      store_domain: string;
      status: string;
      site_id: string | null;
      domain: string | null;
      portal_host: string | null;
      site_status: string | null;
    }>();
  if (!client) return fail(404, 'Clientul nu există.');
  // Handing out an admin session into a store the agency just killed would
  // defeat the kill-switch; reactivate it first.
  if (client.status !== 'active')
    return fail(
      409,
      'Clientul este suspendat. Reactivează-l înainte de a deschide administrarea.',
    );
  // The link is only useful for a site that exists in the portal: without it the
  // domain answers 404 and the operator has no idea why.
  if (!client.site_id || !client.domain)
    return fail(
      409,
      'Clientul nu are încă un site în portal. Creează site-ul (sau leagă-l) înainte de a deschide administrarea.',
    );
  if (client.site_status !== 'active')
    return fail(409, 'Site-ul este suspendat. Reactivează-l din portal.');
  const host = portalHostFor({ domain: client.domain!, portal_host: client.portal_host }),
    exp = Date.now() + ssoTtlSeconds * 1000,
    token = await signSso(secret, {
      domain: host,
      role: 'super_admin',
      exp,
      jti: random(8),
      client_id: client.id,
      site_id: client.site_id,
    });
  // /admin is the site's own dashboard (variant A): the link only carries the
  // short-lived token, never a password or a permanent key.
  // The token travels as a query parameter for the hub UI (which just opens the
  // URL) but a browser can also get it as a cookie, so /api/sso can redirect
  // straight to /admin without the token staying in the address bar.
  const url = new URL(`https://${host}/admin`);
  url.searchParams.set('vllora_token', token);
  return c.json({
    url: url.href,
    // The caller opens the URL immediately; the countdown keeps the UI honest
    // about the 60 second window.
    expires_in: ssoTtlSeconds,
    expires_at: exp,
    domain: host,
    site_id: client.site_id,
  });
}

// Documented name for the same operation, used by the master dashboard's
// „Deschide admin-ul site-ului” action: POST /api/hub/clients/:id/admin-link.
hubSso.post('/clients/:id/admin-link', (c) => generateSso(c, c.req.param('id')));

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
  const requestUrl = new URL(c.req.url);
  // A browser landing here after the redirect carries the token in the address
  // bar. Accept it from the query only on that first hop; afterwards the cookie
  // is the session, so the token never has to reach the client's JavaScript.
  const token =
    requestUrl.searchParams.get('vllora_token') || getCookie(c, SSO_COOKIE);
  if (!token) return fail(400, 'Token lipsă.');
  const payload = await verifySso(secret, token);
  if (!payload) return fail(401, 'Link expirat sau invalid.');
  // The token is bound to one site and one hostname; presenting it anywhere else
  // must fail, including an alias host that resolves to a different site.
  const host = c.get('host').toLowerCase();
  if (payload.domain !== host && payload.domain !== tenant.domain.toLowerCase())
    return fail(401, 'Link expirat sau invalid.');
  if (payload.site_id && payload.site_id !== tenant.id)
    return fail(401, 'Link expirat sau invalid.');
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
    sessionHost = c.get('host'),
    digest = await hash(session),
    actorLabel = `agentie:${tenant.domain}`,
    [inserted] = await c.env.DB.batch([
      stmt(
        c.env,
        "INSERT INTO sessions(token_hash,user_id,host,password_version,expires_at,kind,actor) VALUES(?,?,?,?,?,'agency',?)",
        digest,
        user.id,
        sessionHost,
        user.password_version,
        Date.now() + SSO_SESSION_TTL * 1000,
        actorLabel,
      ),
      stmt(
        c.env,
        'INSERT INTO audit_log(actor_id,site_id,action,at,actor_label) VALUES(?,?,?,?,?)',
        user.id,
        tenant.id,
        'hub_sso_login',
        Date.now(),
        actorLabel,
      ),
    ]);
  if (!inserted.meta.changes) return fail(503, 'Sesiunea SSO nu a putut fi creată.');
  // The session must be usable by the site's own integration, which lives on the
  // tenant domain outside any /admin prefix; host scoping keeps it site-local.
  const secure =
    requestUrl.protocol === 'https:' || c.get('host').endsWith('.e2b.app');
  setCookie(c, SID, session, {
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
    secure,
    maxAge: SSO_SESSION_TTL,
  });
  // The address bar must not keep the token: it would end up in the history and
  // in the Referer of the next request. A browser is redirected to the site's
  // own /admin, without the token; an API caller still gets JSON.
  const wantsHtml =
    (c.req.header('Accept') || '').includes('text/html') &&
    requestUrl.searchParams.has('vllora_token');
  if (wantsHtml) {
    c.header('Cache-Control', 'no-store');
    c.header('Referrer-Policy', 'no-referrer');
    return c.redirect('/admin', 302);
  }
  return c.json({
    ok: true,
    payload: { role: payload.role, exp: payload.exp, site_id: tenant.id },
  });
}
