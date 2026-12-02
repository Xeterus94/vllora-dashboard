import assert from 'node:assert/strict';
import { test } from 'node:test';
import { call, hubEmail, runtime } from './test-runtime.mjs';

// Social login for the operator. Everything external is simulated at the network
// boundary (Google, Apple, their JWKS), so the test proves our own half: the CSRF
// state in KV, the ES256 Apple client secret, the id_token checks, the allow-list
// and the shared KV session. Nothing here depends on DNS.

const encoder = new TextEncoder();

const b64url = (bytes) => {
  let raw = '';
  for (const byte of bytes) raw += String.fromCharCode(byte);
  return btoa(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const json = (value) => b64url(encoder.encode(JSON.stringify(value)));

const unb64url = (value) =>
  Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (ch) =>
    ch.charCodeAt(0),
  );

export async function keyPair(type) {
  return crypto.subtle.generateKey(
    type === 'rsa'
      ? {
          name: 'RSASSA-PKCS1-v1_5',
          modulusLength: 2048,
          publicExponent: new Uint8Array([1, 0, 1]),
          hash: 'SHA-256',
        }
      : { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    type === 'rsa' ? ['sign', 'verify'] : ['sign', 'verify'],
  );
}

async function rsaJwk(pair, kid = 'test-key') {
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  return { kty: 'RSA', n: jwk.n, e: jwk.e, kid, alg: 'RS256', use: 'sig' };
}

async function pem(pair) {
  const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  let raw = '';
  for (const byte of der) raw += String.fromCharCode(byte);
  const lines = btoa(raw).match(/.{1,64}/g).join('\n');
  return `-----BEGIN PRIVATE KEY-----\n${lines}\n-----END PRIVATE KEY-----\n`;
}

async function idToken(pair, kid, claims) {
  const head = json({ alg: 'RS256', kid, typ: 'JWT' }),
    body = json(claims),
    signature = await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      pair.privateKey,
      encoder.encode(`${head}.${body}`),
    );
  return `${head}.${body}.${b64url(new Uint8Array(signature))}`;
}

// A whole social flow, with the provider's answers under the test's control.
async function harness() {
  const rsa = await keyPair('rsa'),
    ec = await keyPair('ec'),
    state = {
      jwks: [await rsaJwk(rsa)],
      issue: null, // claims for the next id_token
      tokenCalls: [],
      authorizeCalls: [],
      tokenStatus: 200,
    };
  const outbound = async (request) => {
    const url = new URL(request.url);
    if (url.hostname === 'www.googleapis.com' || url.hostname === 'appleid.apple.com') {
      if (url.pathname.endsWith('/certs') || url.pathname.endsWith('/keys'))
        return Response.json({ keys: state.jwks });
      if (url.pathname === '/auth/token') {
        const form = new URLSearchParams(await request.text());
        state.tokenCalls.push({ provider: 'apple', form });
        if (state.tokenStatus !== 200) return new Response('no', { status: state.tokenStatus });
        return Response.json({
          id_token: await idToken(rsa, 'test-key', {
            iss: 'https://appleid.apple.com',
            aud: 'ro.vllora.hub',
            exp: Math.floor(Date.now() / 1000) + 600,
            email: hubEmail,
            email_verified: 'true',
            ...state.issue,
          }),
        });
      }
      return new Response('not found', { status: 404 });
    }
    if (url.hostname === 'oauth2.googleapis.com' && url.pathname === '/token') {
      const form = new URLSearchParams(await request.text());
      state.tokenCalls.push({ provider: 'google', form });
      if (state.tokenStatus !== 200) return new Response('no', { status: state.tokenStatus });
      return Response.json({
        id_token: await idToken(rsa, 'test-key', {
          iss: 'https://accounts.google.com',
          aud: 'google-client-id',
          exp: Math.floor(Date.now() / 1000) + 600,
          email: hubEmail,
          email_verified: true,
          ...state.issue,
        }),
      });
    }
    return new Response(null, { status: 502 });
  };
  const env = await runtime({
    outbound,
    bindings: {
      GOOGLE_CLIENT_ID: 'google-client-id',
      GOOGLE_CLIENT_SECRET: 'google-client-secret',
      APPLE_TEAM_ID: 'TEAM123456',
      APPLE_KEY_ID: 'KEY1234567',
      APPLE_SERVICE_ID: 'ro.vllora.hub',
      APPLE_PRIVATE_KEY: await pem(ec),
      VLLORA_ALLOWED_EMAILS: ' colega@vllora.test , ',
    },
  });
  const base = `http://localhost:${env.port}`,
    get = (path, options = {}) => call(env.mf, base, path, options);
  return { env, base, get, state, ecPublic: ec.publicKey };
}

test('oauth: stare CSRF, ES256, allow-list și sesiunea comună', { timeout: 120000 }, async (t) => {
  const { env, base, get, state, ecPublic } = await harness();
  t.after(() => env.close());

  // Only configured providers are advertised.
  const listed = await get('/api/oauth/providers');
  assert.equal(listed.status, 200);
  assert.deepEqual(listed.json.providers, { google: true, apple: true });

  await t.test('start: redirecționează cu state, nonce și redirect_uri corect', async () => {
    const google = await get('/api/oauth/start/google');
    assert.equal(google.status, 302);
    const url = new URL(google.headers.get('location'));
    assert.equal(url.origin, 'https://accounts.google.com');
    assert.equal(url.searchParams.get('client_id'), 'google-client-id');
    assert.equal(url.searchParams.get('redirect_uri'), `${base}/api/oauth/callback`);
    assert.match(url.searchParams.get('state'), /^[a-f0-9]{32}$/);
    assert.match(url.searchParams.get('nonce'), /^[a-f0-9]{32}$/);
    assert.equal(url.searchParams.get('response_mode'), null);

    const apple = await get('/api/oauth/start/apple');
    const appleUrl = new URL(apple.headers.get('location'));
    assert.equal(appleUrl.origin, 'https://appleid.apple.com');
    assert.equal(appleUrl.searchParams.get('response_mode'), 'form_post');
    assert.equal(appleUrl.searchParams.get('client_id'), 'ro.vllora.hub');
    assert.equal(appleUrl.searchParams.get('scope'), 'email');
  });

  await t.test('Google: id_token verificat, sesiune KV emisă, allow-list aplicat', async () => {
    const start = await get('/api/oauth/start/google');
    const params = new URL(start.headers.get('location')).searchParams;
    // The nonce is stored server side, so the provider's answer must echo it.
    state.issue = { nonce: params.get('nonce') };
    const done = await get(
      `/api/oauth/callback?code=abc&state=${params.get('state')}`,
    );
    assert.equal(done.status, 302);
    assert.equal(new URL(done.headers.get('location')).pathname, '/hub/');
    const cookie = done.cookie;
    assert.match(cookie, /^vllora_hub=[a-f0-9]{64}$/);
    const me = await get('/api/hub/auth/me', { cookie });
    assert.equal(me.status, 200);
    assert.equal(me.json.session.email, hubEmail);

    // The same state is worthless the second time.
    const replay = await get(
      `/api/oauth/callback?code=abc&state=${params.get('state')}`,
      { cookie },
    );
    assert.equal(replay.status, 302);
    assert.match(replay.headers.get('location'), /oauth_error=invalid_state/);
  });

  await t.test('Apple: client_secret semnat ES256, callback form_post', async () => {
    const start = await get('/api/oauth/start/apple');
    const params = new URL(start.headers.get('location')).searchParams;
    state.issue = { nonce: params.get('nonce') };
    const body = new URLSearchParams({
      code: 'apple-code',
      state: params.get('state'),
      id_token: 'ignored-by-design',
    });
    const done = await call(env.mf, base, '/api/oauth/callback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    assert.equal(done.status, 302);
    assert.match(done.cookie, /^vllora_hub=/);

    const call_ = state.tokenCalls.at(-1);
    assert.equal(call_.provider, 'apple');
    const secret = call_.form.get('client_secret');
    // header.payload.signature, signed with the ES256 key: verify it ourselves.
    const [head, payload, signature] = secret.split('.');
    assert.equal(JSON.parse(Buffer.from(head, 'base64url').toString()).alg, 'ES256');
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
    assert.equal(claims.iss, 'TEAM123456');
    assert.equal(claims.sub, 'ro.vllora.hub');
    assert.equal(claims.aud, 'https://appleid.apple.com');
    assert.ok(claims.exp - claims.iat <= 3600);
    assert.equal(
      await crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        ecPublic,
        unb64url(signature),
        encoder.encode(`${head}.${payload}`),
      ),
      true,
    );
  });

  await t.test('alt cont decât allow-list → email_not_allowed, fără sesiune', async () => {
    const start = await get('/api/oauth/start/google');
    const params = new URL(start.headers.get('location')).searchParams;
    state.issue = { nonce: params.get('nonce'), email: 'cineva@exemplu.ro' };
    const done = await get(
      `/api/oauth/callback?code=abc&state=${params.get('state')}`,
    );
    assert.equal(done.status, 302);
    assert.match(done.headers.get('location'), /oauth_error=email_not_allowed/);
    assert.equal(done.headers.get('set-cookie'), null);
  });

  await t.test('email neverificat, nonce greșit sau token respins → refuz', async () => {
    const flow = async (issue, mutate = {}) => {
      const start = await get('/api/oauth/start/google');
      const params = new URL(start.headers.get('location')).searchParams;
      state.issue = { nonce: params.get('nonce'), ...issue };
      state.tokenStatus = mutate.tokenStatus ?? 200;
      try {
        return await get(`/api/oauth/callback?code=abc&state=${params.get('state')}`);
      } finally {
        state.issue = null;
        state.tokenStatus = 200;
      }
    };
    assert.match(
      (await flow({ email_verified: false })).headers.get('location'),
      /oauth_error=email_missing/,
    );
    assert.match(
      (await flow({ nonce: 'altceva' })).headers.get('location'),
      /oauth_error=provider_failed/,
    );
    assert.match(
      (await flow({}, { tokenStatus: 400 })).headers.get('location'),
      /oauth_error=provider_failed/,
    );
    // Missing state is never a valid callback.
    const bare = await get('/api/oauth/callback?code=abc');
    assert.match(bare.headers.get('location'), /oauth_error=invalid_state/);
  });

  await t.test('provider necunoscut, metoda greșită și anulare', async () => {
    assert.equal((await get('/api/oauth/start/facebook')).status, 404);
    const wrongType = await call(env.mf, base, '/api/oauth/callback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(wrongType.status, 415);
    const start = await get('/api/oauth/start/google');
    const params = new URL(start.headers.get('location')).searchParams;
    const cancelled = await get(
      `/api/oauth/callback?error=access_denied&state=${params.get('state')}`,
    );
    assert.match(cancelled.headers.get('location'), /oauth_error=cancelled/);
  });
});

test('oauth: fără variabile pe server răspunde clar, nu crapă', { timeout: 60000 }, async (t) => {
  const env = await runtime();
  t.after(() => env.close());
  const get = (path, options) => call(env.mf, `http://localhost:${env.port}`, path, options);

  const listed = await get('/api/oauth/providers');
  assert.deepEqual(listed.json.providers, { google: false, apple: false });

  for (const provider of ['google', 'apple']) {
    const start = await get(`/api/oauth/start/${provider}`);
    assert.equal(start.status, 503);
    assert.match(start.json.error, /nu este configurat/);
  }
  // The password door keeps working, and the hub itself is unaffected.
  assert.equal((await get('/api/hub/auth/me')).status, 401);
});

test('oauth: fără namespace SESSIONS nu pornește niciun flux', { timeout: 60000 }, async (t) => {
  const env = await runtime({
    kvNamespaces: { SESSIONS: null },
    bindings: { GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret' },
  });
  t.after(() => env.close());
  const start = await call(env.mf, `http://localhost:${env.port}`, '/api/oauth/start/google');
  assert.equal(start.status, 503);
  assert.match(start.json.error, /SESSIONS/);
});
