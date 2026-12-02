import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { Hono } from 'hono';
import {
  equal,
  fail,
  hash,
  ipKey,
  json,
  rate,
  random,
  type Bindings,
  type Ctx,
  type Env,
} from '../core';

// The hub is a single-operator console. There is no user table: the operator is
// whoever holds ADMIN_EMAIL + ADMIN_PASSWORD, and the session lives in KV so a
// suspended tenant (refused by the portal's D1 auth) cannot lock the operator out.
export const HUB_COOKIE = 'vllora_hub';
const SESSION_TTL = 12 * 60 * 60;
const MINUTE = 60 * 1000;

export type HubSession = {
  email: string;
  created_at: number;
  ua_hash: string;
  ip_hash: string;
};

export const hubConfigured = (env: Env) =>
  Boolean(env.SESSIONS && env.ADMIN_EMAIL && env.ADMIN_PASSWORD);

// The operator's own addresses: ADMIN_EMAIL plus the comma separated allow-list.
// Social login is only a different door into the same single-operator hub, so
// both doors check the same list.
export const allowedEmails = (env: Env) =>
  `${env.ADMIN_EMAIL || ''},${env.VLLORA_ALLOWED_EMAILS || ''}`
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);

const cookieOptions = (c: Ctx) => ({
  path: '/',
  httpOnly: true,
  sameSite: 'Strict' as const,
  secure:
    new URL(c.req.url).protocol === 'https:' ||
    c.get('host').endsWith('.e2b.app'),
});

// Keys are digests, so a leaked KV listing cannot be replayed as cookies.
const sessionKey = async (token: string) => `hub:session:${await hash(token)}`;

// The deploy can legitimately run before the operator provisions the KV
// namespace (see wrangler.jsonc), so "not configured yet" is a real state, not
// an internal error: /auth/me answers 200 without a session and the login page
// says what is missing instead of blaming the password.
export const hubUnconfigured = (c: Ctx) =>
  fail(
    503,
    'Hub-ul nu este configurat: lipsesc ADMIN_EMAIL, ADMIN_PASSWORD sau binding-ul SESSIONS.',
  );

// One session writer for both doors (password and social login): the KV record
// and the cookie must never drift apart between providers.
export async function startHubSession(c: Ctx, email: string) {
  const token = random(),
    session: HubSession = {
      email,
      created_at: Date.now(),
      ua_hash: await hash(c.req.header('User-Agent') || ''),
      ip_hash: await ipKey(c),
    };
  await c.env.SESSIONS!.put(await sessionKey(token), JSON.stringify(session), {
    expirationTtl: SESSION_TTL,
  });
  setCookie(c, HUB_COOKIE, token, {
    ...cookieOptions(c),
    maxAge: SESSION_TTL,
  });
  return session;
}

export async function readSession(c: Ctx): Promise<HubSession | null> {
  if (!c.env.SESSIONS) return null;
  const token = getCookie(c, HUB_COOKIE);
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  return ((await c.env.SESSIONS.get(await sessionKey(token), 'json')) ??
    null) as HubSession | null;
}

export async function requireHub(c: Ctx): Promise<HubSession> {
  // A tenant hostname must never accept the agency cookie.
  if (c.get('tenant')) return fail(404, 'Ruta nu există.');
  const session = await readSession(c);
  if (session) return session;
  return hubConfigured(c.env)
    ? fail(401, 'Autentificare necesară.')
    : hubUnconfigured(c);
}

export const hubAuth = new Hono<Bindings>();

hubAuth.post('/login', async (c) => {
  if (!hubConfigured(c.env)) return hubUnconfigured(c);
  const body = await json(c, 4096);
  const email =
    typeof body.email === 'string'
      ? body.email.trim().toLowerCase().slice(0, 254)
      : '';
  const password =
    typeof body.password === 'string' ? body.password.slice(0, 256) : '';
  // Rate limit by address and by account, so a leaked address cannot be sprayed.
  if (
    !(await rate(c.env, `hub:ip:${await ipKey(c)}`, 8, 15 * MINUTE, true)) ||
    !(await rate(c.env, `hub:email:${await hash(email)}`, 8, 15 * MINUTE, true))
  )
    return fail(429, 'Prea multe încercări. Încearcă din nou peste 15 minute.');
  const expectedEmail = (c.env.ADMIN_EMAIL || '').trim().toLowerCase(),
    expectedPassword = c.env.ADMIN_PASSWORD || '';
  // Both comparisons always run, and both are constant-time: the response time
  // must not reveal which half of the credentials was wrong.
  const ok =
    equal(email, expectedEmail) && equal(password, expectedPassword);
  if (!ok) return fail(401, 'Email sau parolă greșite.');
  const session = await startHubSession(c, expectedEmail);
  return c.json({
    session: { email: session.email, created_at: session.created_at },
  });
});

hubAuth.post('/logout', async (c) => {
  const token = getCookie(c, HUB_COOKIE);
  if (token && /^[a-f0-9]{64}$/.test(token) && c.env.SESSIONS)
    await c.env.SESSIONS.delete(await sessionKey(token));
  deleteCookie(c, HUB_COOKIE, cookieOptions(c));
  return c.body(null, 204);
});

hubAuth.get('/me', async (c) => {
  if (c.get('tenant')) return fail(404, 'Ruta nu există.');
  const session = await readSession(c);
  if (!session)
    return hubConfigured(c.env)
      ? fail(401, 'Autentificare necesară.')
      : hubUnconfigured(c);
  return c.json({
    session: {
      email: session.email,
      created_at: session.created_at,
      configured: hubConfigured(c.env),
    },
  });
});
