import { Hono } from 'hono';
import { fail, hash, random, type Bindings, type Ctx, type Env } from '../core';
import {
  allowedEmails,
  hubConfigured,
  hubUnconfigured,
  startHubSession,
} from './auth';

// Social login is a second door into the same single-operator hub, not a second
// account system: the allowed addresses are ADMIN_EMAIL + VLLORA_ALLOWED_EMAILS,
// the session is the existing KV one (`hub:session:*`, cookie `vllora_hub`), and
// a provider never sees anything but its own client id.
//
// Everything here uses Web Crypto only (no node:crypto), so it runs unchanged on
// Cloudflare Workers: ES256 for Apple's client secret and RS256 verification for
// the id_token, which is checked locally against the provider's published JWKS.

const encoder = new TextEncoder();
const MINUTE = 60 * 1000;
const STATE_TTL = 10 * MINUTE;

type Provider = 'google' | 'apple';

const ENDPOINTS = {
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    issuer: 'https://accounts.google.com',
    scope: 'openid email',
  },
  apple: {
    authorize: 'https://appleid.apple.com/auth/authorize',
    token: 'https://appleid.apple.com/auth/token',
    issuer: 'https://appleid.apple.com',
    scope: 'email',
  },
} as const;

const isProvider = (value: string): value is Provider =>
  value === 'google' || value === 'apple';

// Apple sends `email_verified` as a string, Google as a boolean.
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

const appleKey = (env: Env) =>
  (env.APPLE_PRIVATE_KEY || '').replace(/\\n/g, '\n').trim();

export const providerReady = (env: Env, provider: Provider) =>
  Boolean(env.SESSIONS) &&
  allowedEmails(env).length > 0 &&
  (provider === 'google'
    ? Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET)
    : Boolean(
        env.APPLE_TEAM_ID &&
          env.APPLE_KEY_ID &&
          env.APPLE_SERVICE_ID &&
          appleKey(env),
      ));

const providerUnconfigured = () =>
  fail(
    503,
    'Login-ul social nu este configurat pe server: lipsesc variabilele OAuth pentru acest furnizor.',
  );

// The callback URL has to be registered with the provider, so it is derived from
// the origin the request actually arrived on (behind a proxy that is still the
// public origin) and can be pinned with OAUTH_REDIRECT_URI.
const redirectUri = (c: Ctx) =>
  c.env.OAUTH_REDIRECT_URI || `${new URL(c.req.url).origin}/api/oauth/callback`;

// ---------------------------------------------------------------------------
// State (CSRF, single use, 10 minutes) — kept in the hub's KV namespace
// ---------------------------------------------------------------------------

const stateKey = async (state: string) => `hub:oauth:state:${await hash(state)}`;

type StateRecord = {
  provider: Provider;
  nonce: string;
  redirect_uri: string;
};

const startState = async (c: Ctx, provider: Provider, uri: string) => {
  const state = random(16),
    nonce = random(16),
    record: StateRecord = { provider, nonce, redirect_uri: uri };
  await c.env.SESSIONS!.put(await stateKey(state), JSON.stringify(record), {
    expirationTtl: STATE_TTL / 1000,
  });
  return { state, nonce };
};

// Reading and deleting in one place is what makes the state single use: a
// replayed callback finds nothing in KV and fails before touching the provider.
const consumeState = async (c: Ctx, state: string) => {
  if (!/^[a-f0-9]{32}$/.test(state)) return null;
  const key = await stateKey(state);
  const record = (await c.env.SESSIONS!.get(key, 'json')) as StateRecord | null;
  if (record) await c.env.SESSIONS!.delete(key);
  return record;
};

// ---------------------------------------------------------------------------
// Apple: the client secret is a short-lived ES256 JWT signed with the .p8 key
// ---------------------------------------------------------------------------

export async function appleClientSecret(env: Env, now = Date.now()) {
  const team = env.APPLE_TEAM_ID,
    keyId = env.APPLE_KEY_ID,
    service = env.APPLE_SERVICE_ID,
    pem = appleKey(env);
  if (!team || !keyId || !service || !pem) return null;
  const body = pem
    .replace(/-----BEGIN PRIVATE KEY-----/, '')
    .replace(/-----END PRIVATE KEY-----/, '')
    .replace(/\s+/g, '');
  let der: Uint8Array;
  try {
    der = unb64url(body.replace(/\+/g, '-').replace(/\//g, '_'));
  } catch {
    return null;
  }
  let key: CryptoKey;
  try {
    key = await crypto.subtle.importKey(
      'pkcs8',
      der,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['sign'],
    );
  } catch {
    return null;
  }
  const iat = Math.floor(now / 1000),
    header = b64url(encoder.encode(JSON.stringify({ alg: 'ES256', kid: keyId }))),
    payload = b64url(
      encoder.encode(
        JSON.stringify({
          iss: team,
          iat,
          // Apple rejects secrets valid for more than six months.
          exp: iat + 3600,
          aud: ENDPOINTS.apple.issuer,
          sub: service,
        }),
      ),
    );
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    encoder.encode(`${header}.${payload}`),
  );
  return `${header}.${payload}.${b64url(new Uint8Array(signature))}`;
}

// ---------------------------------------------------------------------------
// id_token verification (RS256 against the provider's JWKS, cached in KV)
// ---------------------------------------------------------------------------

type Jwk = { kid?: string; kty: string; n: string; e: string };

const jwksUrl = (provider: Provider) =>
  provider === 'google'
    ? 'https://www.googleapis.com/oauth2/v3/certs'
    : 'https://appleid.apple.com/auth/keys';

async function signingKey(c: Ctx, provider: Provider, kid?: string) {
  const cacheKey = `hub:oauth:jwks:${provider}`,
    cached = (await c.env.SESSIONS!.get(cacheKey, 'json')) as { keys?: Jwk[] } | null;
  let keys = cached?.keys;
  if (!keys?.length) {
    const response = await fetch(jwksUrl(provider));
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
  provider: Provider,
  token: string,
  expected: { audience: string; nonce: string },
): Promise<Claims | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const header = jsonPart<{ alg?: string; kid?: string }>(parts[0]),
    claims = jsonPart<Claims>(parts[1]);
  if (!header || !claims || header.alg !== 'RS256') return null;
  const key = await signingKey(c, provider, header.kid);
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
    claims.iss !== ENDPOINTS[provider].issuer ||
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

const login = '/hub/';

const back = (c: Ctx, error: string) =>
  c.redirect(`${new URL(c.req.url).origin}${login}?oauth_error=${error}`, 302);

// Errors never land in the console of a stranger: the reason travels as a short
// code to the login screen, which turns it into a sentence.
const codes: Record<string, string> = {
  cancelled: 'Autorizarea a fost anulată.',
  invalid_state: 'Sesiunea de autorizare a expirat. Încearcă din nou.',
  provider_failed: 'Furnizorul nu a confirmat autentificarea. Încearcă din nou.',
  email_missing: 'Furnizorul nu a trimis o adresă de email pentru acest cont.',
  email_not_allowed: 'Contul ales nu are acces la acest hub.',
};

export const oauthErrorText = (code: string) => codes[code] ?? null;

export const hubOAuth = new Hono<Bindings>();

// Which buttons the login screen may show. Public by design: names only.
hubOAuth.get('/providers', (c) =>
  c.json({
    configured: hubConfigured(c.env),
    providers: {
      google: providerReady(c.env, 'google'),
      apple: providerReady(c.env, 'apple'),
    },
  }),
);

hubOAuth.get('/start/:provider', async (c) => {
  const name = c.req.param('provider');
  if (!isProvider(name)) return fail(404, 'Furnizor necunoscut.');
  if (!c.env.SESSIONS) return hubUnconfigured(c);
  if (!providerReady(c.env, name)) return providerUnconfigured();

  const uri = redirectUri(c),
    { state, nonce } = await startState(c, name, uri),
    params = new URLSearchParams({
      client_id: name === 'google' ? c.env.GOOGLE_CLIENT_ID! : c.env.APPLE_SERVICE_ID!,
      redirect_uri: uri,
      response_type: 'code',
      scope: ENDPOINTS[name].scope,
      state,
      nonce,
    });
  // Apple only answers with a POST to the redirect URI, and only the first
  // consent carries the email (and the name).
  if (name === 'apple') params.set('response_mode', 'form_post');
  if (name === 'google') params.set('prompt', 'select_account');

  return c.redirect(`${ENDPOINTS[name].authorize}?${params.toString()}`, 302);
});

// Google answers with GET; Apple answers with a form_post. Both are handled
// here, and both are protected by the same single-use state stored in KV.
const complete = async (c: Ctx, params: URLSearchParams) => {
  if (!c.env.SESSIONS) return hubUnconfigured(c);
  const state = params.get('state') || '',
    record = await consumeState(c, state);
  if (!record) return back(c, 'invalid_state');
  if (!providerReady(c.env, record.provider)) return providerUnconfigured();
  // A cancellation comes back as error=access_denied with no code.
  if (params.get('error')) return back(c, 'cancelled');
  const code = params.get('code');
  if (!code) return back(c, 'provider_failed');

  const clientId =
      record.provider === 'google' ? c.env.GOOGLE_CLIENT_ID! : c.env.APPLE_SERVICE_ID!,
    secret =
      record.provider === 'google'
        ? c.env.GOOGLE_CLIENT_SECRET!
        : await appleClientSecret(c.env);
  if (!secret) return back(c, 'provider_failed');

  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    client_id: clientId,
    client_secret: secret,
    redirect_uri: record.redirect_uri,
  });
  const answer = await fetch(ENDPOINTS[record.provider].token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: form.toString(),
  }).catch(() => null);
  if (!answer?.ok) return back(c, 'provider_failed');
  const tokens = (await answer.json().catch(() => null)) as
    | { id_token?: string }
    | null;
  if (!tokens?.id_token) return back(c, 'provider_failed');

  const claims = await verifyIdToken(c, record.provider, tokens.id_token, {
    audience: clientId,
    nonce: record.nonce,
  });
  if (!claims) return back(c, 'provider_failed');
  const email = (claims.email || '').trim().toLowerCase();
  if (!email) return back(c, 'email_missing');
  // The provider must vouch for the address; otherwise "login with Google"
  // would be a way to claim any address in the allow-list.
  if (!truthy(claims.email_verified)) return back(c, 'email_missing');
  if (!allowedEmails(c.env).includes(email)) return back(c, 'email_not_allowed');

  await startHubSession(c, email);
  // One redirect back into the hub, with no token left in the address bar.
  return c.redirect(`${new URL(c.req.url).origin}${login}`, 302);
};

hubOAuth.get('/callback', async (c) => complete(c, new URL(c.req.url).searchParams));

hubOAuth.post('/callback', async (c) => {
  const type = c.req.header('Content-Type') || '';
  if (!type.includes('application/x-www-form-urlencoded'))
    return fail(415, 'Format neacceptat.');
  const body = await c.req.text();
  if (body.length > 8192) return fail(413, 'Cerere prea mare.');
  return complete(c, new URLSearchParams(body));
});

