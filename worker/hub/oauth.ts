import { Hono } from 'hono';
import { fail, hash, random, type Bindings, type Ctx, type Env } from '../core';
import {
  allowedEmails,
  hubConfigured,
  hubUnconfigured,
  startHubSession,
} from './auth';

// Google login is a second door into the same single-operator hub, not a second
// account system: the allowed addresses are ADMIN_EMAIL + VLLORA_ALLOWED_EMAILS,
// the session is the existing KV one (`hub:session:*`, cookie `vllora_hub`), and
// the provider never sees anything but its own client id.
//
// Everything here uses Web Crypto only (no node:crypto), so it runs unchanged on
// Cloudflare Workers: the id_token is verified locally against Google's JWKS.

const encoder = new TextEncoder();
const MINUTE = 60 * 1000;
const STATE_TTL = 10 * MINUTE;
const GOOGLE_AUTHORIZE = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const GOOGLE_JWKS = 'https://www.googleapis.com/oauth2/v3/certs';
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

// Google sends `email_verified` as a boolean, but treat the string form the same.
const truthy = (value: unknown) => value === true || value === 'true';

const b64url = (bytes: Uint8Array) => {
  let raw = '';
  for (const byte of bytes) raw += String.fromCharCode(byte);
  return btoa(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const unb64url = (value: string) => {
  const raw = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (ch) => ch.charCodeAt(0));
};

const jsonPart = <T>(value: string): T | null => {
  try {
    return JSON.parse(new TextDecoder().decode(unb64url(value))) as T;
  } catch {
    return null;
  }
};

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

export const googleReady = (env: Env) =>
  Boolean(
    env.SESSIONS &&
      allowedEmails(env).length > 0 &&
      env.GOOGLE_CLIENT_ID &&
      env.GOOGLE_CLIENT_SECRET,
  );

const NOT_CONFIGURED =
  'Login-ul cu Google nu este configurat pe server: lipsesc GOOGLE_CLIENT_ID și GOOGLE_CLIENT_SECRET.';

// The callback URL has to be registered in the Google Cloud console, so it is
// derived from the origin the request actually arrived on and can be pinned with
// OAUTH_REDIRECT_URI when a proxy does not preserve the public origin.
const redirectUri = (c: Ctx) =>
  c.env.OAUTH_REDIRECT_URI || `${new URL(c.req.url).origin}/api/oauth/callback`;

// ---------------------------------------------------------------------------
// State (CSRF, single use, 10 minutes) — kept in the hub's KV namespace
// ---------------------------------------------------------------------------

const stateKey = async (state: string) => `hub:oauth:state:${await hash(state)}`;

type StateRecord = { nonce: string; redirect_uri: string };

const startState = async (c: Ctx, uri: string) => {
  const state = random(16),
    nonce = random(16),
    record: StateRecord = { nonce, redirect_uri: uri };
  await c.env.SESSIONS!.put(await stateKey(state), JSON.stringify(record), {
    expirationTtl: STATE_TTL / 1000,
  });
  return { state, nonce };
};

// Reading and deleting in one place is what makes the state single use: a
// replayed callback finds nothing in KV and fails before calling Google.
const consumeState = async (c: Ctx, state: string) => {
  if (!/^[a-f0-9]{32}$/.test(state)) return null;
  const key = await stateKey(state);
  const record = (await c.env.SESSIONS!.get(key, 'json')) as StateRecord | null;
  if (record) await c.env.SESSIONS!.delete(key);
  return record;
};

// ---------------------------------------------------------------------------
// id_token verification (RS256 against Google's JWKS, cached in KV)
// ---------------------------------------------------------------------------

type Jwk = { kid?: string; kty: string; n: string; e: string };

async function signingKey(c: Ctx, kid?: string) {
  const cacheKey = 'hub:oauth:google:jwks',
    cached = (await c.env.SESSIONS!.get(cacheKey, 'json')) as { keys?: Jwk[] } | null;
  let keys = cached?.keys;
  if (!keys?.length) {
    const response = await fetch(GOOGLE_JWKS);
    if (!response.ok) return null;
    const body = (await response.json()) as { keys?: Jwk[] };
    keys = body.keys ?? [];
    if (keys.length)
      await c.env.SESSIONS!.put(cacheKey, JSON.stringify({ keys }), {
        expirationTtl: 3600,
      });
  }
  const jwk = kid ? keys.find((key) => key.kid === kid) : keys[0];
  if (!jwk) return null;
  try {
    return await crypto.subtle.importKey(
      'jwk',
      { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
  } catch {
    return null;
  }
}

type Claims = {
  iss?: string;
  aud?: string | string[];
  exp?: number;
  email?: string;
  email_verified?: unknown;
  nonce?: string;
};

export async function verifyIdToken(
  c: Ctx,
  token: string,
  expected: { audience: string; nonce: string },
): Promise<Claims | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const header = jsonPart<{ alg?: string; kid?: string }>(parts[0]),
    claims = jsonPart<Claims>(parts[1]);
  if (!header || !claims || header.alg !== 'RS256') return null;
  const key = await signingKey(c, header.kid);
  if (!key) return null;
  const valid = await crypto.subtle.verify(
    { name: 'RSASSA-PKCS1-v1_5' },
    key,
    unb64url(parts[2]),
    encoder.encode(`${parts[0]}.${parts[1]}`),
  );
  if (!valid) return null;
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (
    !GOOGLE_ISSUERS.includes(claims.iss || '') ||
    !audience.includes(expected.audience) ||
    typeof claims.exp !== 'number' ||
    claims.exp * 1000 <= Date.now() ||
    claims.nonce !== expected.nonce
  )
    return null;
  return claims;
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

const LOGIN_PAGE = '/hub/';

// Errors never land in the address bar as text: the reason travels as a short
// code and the login screen turns it into a sentence.
const codes: Record<string, string> = {
  cancelled: 'Autorizarea a fost anulată.',
  invalid_state: 'Sesiunea de autorizare a expirat. Încearcă din nou.',
  provider_failed: 'Google nu a confirmat autentificarea. Încearcă din nou.',
  email_missing: 'Google nu a trimis o adresă de email verificată.',
  email_not_allowed: 'Contul ales nu are acces la acest hub.',
};

export const oauthErrorText = (code: string) => codes[code] ?? null;

const back = (c: Ctx, error: string) =>
  c.redirect(`${new URL(c.req.url).origin}${LOGIN_PAGE}?oauth_error=${error}`, 302);

export const hubOAuth = new Hono<Bindings>();

// Whether the login screen may show the button at all. Public by design: it
// answers with booleans, never with the client id or the secret.
hubOAuth.get('/providers', (c) =>
  c.json({
    configured: hubConfigured(c.env),
    providers: { google: googleReady(c.env) },
  }),
);

hubOAuth.get('/start/google', async (c) => {
  if (!c.env.SESSIONS) return hubUnconfigured(c);
  if (!googleReady(c.env)) fail(503, NOT_CONFIGURED);

  const uri = redirectUri(c),
    { state, nonce } = await startState(c, uri),
    params = new URLSearchParams({
      client_id: c.env.GOOGLE_CLIENT_ID!,
      redirect_uri: uri,
      response_type: 'code',
      scope: 'openid email',
      state,
      nonce,
      prompt: 'select_account',
    });
  return c.redirect(`${GOOGLE_AUTHORIZE}?${params.toString()}`, 302);
});

// Google answers the consent screen with a GET carrying ?code&state.
hubOAuth.get('/callback', async (c) => {
  if (!c.env.SESSIONS) return hubUnconfigured(c);
  const params = new URL(c.req.url).searchParams,
    record = await consumeState(c, params.get('state') || '');
  if (!record) return back(c, 'invalid_state');
  if (!googleReady(c.env)) fail(503, NOT_CONFIGURED);
  // A refusal comes back as error=access_denied with no code.
  if (params.get('error')) return back(c, 'cancelled');
  const code = params.get('code');
  if (!code) return back(c, 'provider_failed');

  const clientId = c.env.GOOGLE_CLIENT_ID!;
  const answer = await fetch(GOOGLE_TOKEN, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      client_id: clientId,
      client_secret: c.env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: record.redirect_uri,
    }).toString(),
  }).catch(() => null);
  if (!answer?.ok) return back(c, 'provider_failed');
  const tokens = (await answer.json().catch(() => null)) as { id_token?: string } | null;
  if (!tokens?.id_token) return back(c, 'provider_failed');

  const claims = await verifyIdToken(c, tokens.id_token, {
    audience: clientId,
    nonce: record.nonce,
  });
  if (!claims) return back(c, 'provider_failed');
  const email = (claims.email || '').trim().toLowerCase();
  if (!email) return back(c, 'email_missing');
  // Google must vouch for the address; otherwise "login with Google" would be a
  // way to claim any address in the allow-list.
  if (!truthy(claims.email_verified)) return back(c, 'email_missing');
  if (!allowedEmails(c.env).includes(email)) return back(c, 'email_not_allowed');

  await startHubSession(c, email);
  // One redirect back into the hub, with no token left in the address bar.
  return c.redirect(`${new URL(c.req.url).origin}${LOGIN_PAGE}`, 302);
});

// Only GET is part of the flow (Google does not use form_post).
hubOAuth.post('/callback', (c) =>
  fail(405, 'Metoda nu este acceptată: callback-ul Google este un GET.'),
);
