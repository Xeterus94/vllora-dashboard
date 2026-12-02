import assert from 'node:assert/strict';
import { test } from 'node:test';
import { call, hubEmail, runtime } from './test-runtime.mjs';

// Google login for the operator. Google is simulated at the network boundary
// (token endpoint and JWKS), so the test proves our own half: the CSRF state in
// KV, the id_token checks, the allow-list and the shared KV session. Nothing
// here depends on DNS.

const encoder = new TextEncoder();

const b64url = (bytes) => {
  let raw = '';
  for (const byte of bytes) raw += String.fromCharCode(byte);
  return btoa(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const json = (value) => b64url(encoder.encode(JSON.stringify(value)));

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

// A whole login flow, with Google's answers under the test's control.
async function harness({ bindings = {} } = {}) {
  const rsa = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  const jwk = await crypto.subtle.exportKey('jwk', rsa.publicKey);
  const state = {
    issue: {}, // claims for the next id_token
    tokenCalls: [],
    tokenStatus: 200,
  };
  const outbound = async (request) => {
    const url = new URL(request.url);
    if (url.hostname !== 'www.googleapis.com' && url.hostname !== 'oauth2.googleapis.com')
      return new Response(null, { status: 502 });
    if (url.pathname === '/oauth2/v3/certs')
      return Response.json({ keys: [{ kty: 'RSA', n: jwk.n, e: jwk.e, kid: 'test-key' }] });
    if (url.pathname === '/token') {
      const form = new URLSearchParams(await request.text());
      state.tokenCalls.push(form);
      if (state.tokenStatus !== 200)
        return new Response('no', { status: state.tokenStatus });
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
    return new Response('not found', { status: 404 });
  };
  const env = await runtime({
    outbound,
    bindings: {
      GOOGLE_CLIENT_ID: 'google-client-id',
      GOOGLE_CLIENT_SECRET: 'google-client-secret',
      VLLORA_ALLOWED_EMAILS: ' colega@vllora.test , ',
      ...bindings,
    },
  });
  const base = `http://localhost:${env.port}`,
    get = (path, options = {}) => call(env.mf, base, path, options);
  return { env, base, get, state };
}

// Starts a flow and returns the parameters Google would receive.
async function start(get) {
  const response = await get('/api/oauth/start/google');
  assert.equal(response.status, 302);
  return new URL(response.headers.get('location')).searchParams;
}

test('oauth Google: state CSRF, id_token verificat, allow-list, sesiune KV', { timeout: 120000 }, async (t) => {
  const { env, base, get, state } = await harness();
  t.after(() => env.close());

  const listed = await get('/api/oauth/providers');
  assert.equal(listed.status, 200);
  assert.deepEqual(listed.json.providers, { google: true });

  await t.test('start: parametrii ceruți de Google', async () => {
    const params = await start(get);
    assert.equal(params.get('client_id'), 'google-client-id');
    assert.equal(params.get('response_type'), 'code');
    assert.equal(params.get('scope'), 'openid email');
    assert.equal(params.get('redirect_uri'), `${base}/api/oauth/callback`);
    assert.match(params.get('state'), /^[a-f0-9]{32}$/);
    assert.match(params.get('nonce'), /^[a-f0-9]{32}$/);
    assert.equal(params.get('prompt'), 'select_account');
    // The client secret never travels through the browser.
    assert.equal(params.get('client_secret'), null);
  });

  await t.test('callback: sesiune emisă, token schimbat cu secretul, un singur uz', async () => {
    const params = await start(get);
    state.issue = { nonce: params.get('nonce') };
    const done = await get(`/api/oauth/callback?code=abc&state=${params.get('state')}`);
    assert.equal(done.status, 302);
    // No token in the address bar, just the login page.
    assert.equal(new URL(done.headers.get('location')).pathname, '/hub/');
    assert.equal(new URL(done.headers.get('location')).search, '');
    assert.match(done.cookie, /^vllora_hub=[a-f0-9]{64}$/);

    const exchange = state.tokenCalls.at(-1);
    assert.equal(exchange.get('grant_type'), 'authorization_code');
    assert.equal(exchange.get('code'), 'abc');
    assert.equal(exchange.get('client_secret'), 'google-client-secret');
    assert.equal(exchange.get('redirect_uri'), `${base}/api/oauth/callback`);

    const me = await get('/api/hub/auth/me', { cookie: done.cookie });
    assert.equal(me.status, 200);
    assert.equal(me.json.session.email, hubEmail);

    // The same state is worthless the second time.
    const replay = await get(`/api/oauth/callback?code=abc&state=${params.get('state')}`);
    assert.equal(replay.status, 302);
    assert.match(replay.headers.get('location'), /oauth_error=invalid_state/);
    assert.equal(replay.headers.get('set-cookie'), null);
  });

  await t.test('alt cont Google → email_not_allowed, fără sesiune', async () => {
    const params = await start(get);
    state.issue = { nonce: params.get('nonce'), email: 'cineva@exemplu.ro' };
    const done = await get(`/api/oauth/callback?code=abc&state=${params.get('state')}`);
    assert.equal(done.status, 302);
    assert.match(done.headers.get('location'), /oauth_error=email_not_allowed/);
    assert.equal(done.headers.get('set-cookie'), null);
    state.issue = {};
  });

  await t.test('email neverificat, nonce străin, token respins → refuz', async () => {
    const flow = async (issue, mutate = {}) => {
      const params = await start(get);
      state.issue = { nonce: params.get('nonce'), ...issue };
      state.tokenStatus = mutate.tokenStatus ?? 200;
      try {
        return await get(
          `/api/oauth/callback?code=abc&state=${params.get('state')}`,
        );
      } finally {
        state.issue = {};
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
  });

  await t.test('state lipsă, anulare și metoda greșită', async () => {
    const bare = await get('/api/oauth/callback?code=abc');
    assert.match(bare.headers.get('location'), /oauth_error=invalid_state/);

    const params = await start(get);
    const cancelled = await get(
      `/api/oauth/callback?error=access_denied&state=${params.get('state')}`,
    );
    assert.match(cancelled.headers.get('location'), /oauth_error=cancelled/);

    // Google's callback is a GET; a POST is refused, not silently accepted.
    const wrong = await call(env.mf, base, '/api/oauth/callback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'code=abc&state=x',
    });
    assert.equal(wrong.status, 405);
    assert.equal((await get('/api/oauth/start/apple')).status, 404);
  });
});

test('oauth Google: fără variabile răspunde clar, nu crapă', { timeout: 60000 }, async (t) => {
  const env = await runtime();
  t.after(() => env.close());
  const get = (path, options) =>
    call(env.mf, `http://localhost:${env.port}`, path, options);

  const listed = await get('/api/oauth/providers');
  assert.deepEqual(listed.json.providers, { google: false });

  const started = await get('/api/oauth/start/google');
  assert.equal(started.status, 503);
  assert.match(started.json.error, /nu este configurat/);
  assert.match(started.json.error, /GOOGLE_CLIENT_ID/);

  // The password door and the hub itself are unaffected.
  assert.equal((await get('/api/hub/auth/me')).status, 401);
});

test('oauth Google: doar unul din cele două variabile nu e suficient', { timeout: 60000 }, async (t) => {
  const env = await runtime({ bindings: { GOOGLE_CLIENT_ID: 'id' } });
  t.after(() => env.close());
  const listed = await call(env.mf, `http://localhost:${env.port}`, '/api/oauth/providers');
  assert.deepEqual(listed.json.providers, { google: false });
});

test('oauth Google: fără namespace SESSIONS nu pornește niciun flux', { timeout: 60000 }, async (t) => {
  const env = await runtime({
    kvNamespaces: { SESSIONS: null },
    bindings: { GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret' },
  });
  t.after(() => env.close());
  const started = await call(
    env.mf,
    `http://localhost:${env.port}`,
    '/api/oauth/start/google',
  );
  assert.equal(started.status, 503);
  assert.match(started.json.error, /SESSIONS/);
});
