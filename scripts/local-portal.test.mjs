import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bootstrapToken, call, clientPassword, masterPassword, runtime } from './test-runtime.mjs';

// The contract a site's own /admin dashboard relies on (variant A): the site is
// identified by its hostname, branding comes from Vllora, content is read and
// written with a revision, permissions are enforced server-side and integration
// secrets never come back through any response.
const send = (body, options = {}) => ({ method: 'POST', body, ...options });
const put = (body) => ({ method: 'PUT', body });
const must = (r, status) => {
  assert.equal(r.status, status, r.contents);
  return r;
};
// Two tenants with two different brands, on two different hosts.
const frizeriaHost = 'frizeriata.ro',
  fitoplantHost = 'fitoplant.ro';

test('portalul local: branding, CMS, permisiuni și integrări', { timeout: 120_000 }, async (t) => {
  const env = await runtime({});
  t.after(() => env.close());
  const { mf } = env;
  const platform = 'http://localhost';
  const site = (host, path, options) => call(mf, `http://${host}`, path, options);
  const api = (path, options) => call(mf, platform, path, options);

  // ── fixtures: master, two sites, one client account each ──────────────────
  must(
    await api(
      '/api/bootstrap',
      send(
        { username: 'master', name: 'Master', password: masterPassword },
        { headers: { 'x-bootstrap-token': bootstrapToken } },
      ),
    ),
    201,
  );
  const master = must(
    await api('/api/auth/login', send({ username: 'master', password: masterPassword })),
    200,
  ).cookie;

  const makeSite = async (domain, name, colors, type) => {
    const created = must(
      await api('/api/admin/sites', {
        ...send({
          domain,
          name,
          site_type: type,
          primary_color: colors[0],
          secondary_color: colors[1],
          accent_color: colors[2],
        }),
        cookie: master,
      }),
      201,
    );
    return created.json.site;
  };
  const frizeria = await makeSite(
    frizeriaHost,
    'Frizeria T.A.',
    ['#1b4d3e', '#c9a227', '#f2efe6'],
    'appointments',
  );
  const fitoplant = await makeSite(
    fitoplantHost,
    'FITOPLANT ROMBAN',
    ['#2f5d1f', '#8bc34a', '#f7f7ef'],
    'ecommerce',
  );
  // A client account on each site. The password is generated server-side and
  // returned once as `temporary_password`; it is never chosen by the caller.
  const addAccount = async (siteId, username) => {
    const r = must(
      await call(mf, platform, `/api/admin/sites/${siteId}/users`, {
        ...send({ username, name: username }),
        cookie: master,
      }),
      201,
    );
    assert.match(r.json.temporary_password, /^[A-Za-z2-9]{4}-[A-Za-z2-9]{5}-[A-Za-z2-9]{5}$/);
    return { user: r.json.user, password: r.json.temporary_password };
  };
  const frizeriaAccount = await addAccount(frizeria.id, 'frizeria.owner');
  const fitoplantAccount = await addAccount(fitoplant.id, 'fitoplant.owner');

  // The client password is temporary by contract: sign in, then change it.
  const loginClient = async (host, username, password) => {
    const first = must(
      await site(host, '/api/auth/login', send({ username, password })),
      200,
    );
    assert.equal(first.json.must_change_password, true);
    // The change requires the session cookie the login returned.
    const changed = must(
      await site(host, '/api/auth/change-password', {
        ...send({ current_password: password, new_password: 'ParolaNoua!2026' }),
        cookie: first.cookie,
      }),
      200,
    );
    return changed.cookie || first.cookie;
  };

  let frizeriaCookie, fitoplantCookie;

  await t.test('brandingul fiecărui site vine din Vllora, nu dintr-o constantă', async () => {
    frizeriaCookie = await loginClient(
      frizeriaHost,
      'frizeria.owner',
      frizeriaAccount.password,
    );
    fitoplantCookie = await loginClient(
      fitoplantHost,
      'fitoplant.owner',
      fitoplantAccount.password,
    );

    const a = must(
      await site(frizeriaHost, '/api/portal/branding', { cookie: frizeriaCookie }),
      200,
    ).json;
    const b = must(
      await site(fitoplantHost, '/api/portal/branding', { cookie: fitoplantCookie }),
      200,
    ).json;

    assert.equal(a.name, 'Frizeria T.A.');
    assert.equal(b.name, 'FITOPLANT ROMBAN');
    assert.deepEqual(a.colors, { primary: '#1b4d3e', secondary: '#c9a227', accent: '#f2efe6' });
    assert.deepEqual(b.colors, { primary: '#2f5d1f', secondary: '#8bc34a', accent: '#f7f7ef' });
    assert.notDeepEqual(a.colors, b.colors);

    // No logo uploaded: the fallback is the site's initials, not the platform mark.
    assert.equal(a.fallback.logo, 'initials');
    assert.match(a.logo_url, /^data:image\/svg\+xml,/);
    assert.match(decodeURIComponent(a.logo_url), /FT/);
    // The platform mark is offered separately, so a dashboard knows what it is.
    assert.match(a.platform_mark, /vllora-logo\.svg$/);

    // Branding needs a session: a site's identity is not public data.
    must(await site(frizeriaHost, '/api/portal/branding'), 401);
    // ... and a session from site A cannot read site B's branding: the host is
    // what selects the tenant, the cookie is not portable.
    must(
      await site(fitoplantHost, '/api/portal/branding', { cookie: frizeriaCookie }),
      401,
    );
  });

  await t.test('CMS: citire, salvare cu revizie și conflict fără suprascriere', async () => {
    const first = must(
      await site(frizeriaHost, '/api/portal/content', { cookie: frizeriaCookie }),
      200,
    ).json;
    assert.ok(first.revision);

    const saved = must(
      await site(
        frizeriaHost,
        '/api/portal/content',
        {
          ...put({ revision: first.revision, content: { siteName: 'Frizeria T.A.', heroTitle: 'Tuns în Timișoara' } }),
          cookie: frizeriaCookie,
        },
      ),
      200,
    );
    assert.ok(saved.json.revision && saved.json.revision !== first.revision);

    // The same base revision twice: the second write must be refused, and the
    // stored content must stay what the first write put there.
    const conflict = must(
      await site(
        frizeriaHost,
        '/api/portal/content',
        {
          ...put({ revision: first.revision, content: { siteName: 'Altceva', heroTitle: 'Suprascris' } }),
          cookie: frizeriaCookie,
        },
      ),
      409,
    );
    assert.match(conflict.json.error, /modificat|revizie|reîncarcă/i);

    const after = must(
      await site(frizeriaHost, '/api/portal/content', { cookie: frizeriaCookie }),
      200,
    ).json;
    assert.equal(after.content.heroTitle, 'Tuns în Timișoara');
    assert.notEqual(after.content.siteName, 'Altceva');

    // The public API serves published content only, and never the private bits.
    const publicContent = must(
      await api(`/api/content?site=${frizeriaHost}`),
      200,
    ).json;
    assert.equal(publicContent.businessName, 'Frizeria T.A.');
    const raw = JSON.stringify(publicContent);
    assert.equal(/tracking_token|notes|secret|revision/i.test(raw), false);
  });

  await t.test('permisiunile se verifică pe server, nu doar în interfață', async () => {
    // A viewer account: reads the branding, never the content or integrations.
    const viewer = must(
      await call(mf, platform, `/api/admin/sites/${frizeria.id}/users`, {
        ...send({
          username: 'frizeria.viewer',
          name: 'Doar citire',
          permissions: ['stats'],
        }),
        cookie: master,
      }),
      201,
    );
    assert.deepEqual(viewer.json.user.permissions, ['stats']);

    const first = must(
      await site(
        frizeriaHost,
        '/api/auth/login',
        send({ username: 'frizeria.viewer', password: viewer.json.temporary_password }),
      ),
      200,
    );
    must(
      await site(frizeriaHost, '/api/auth/change-password', {
        ...send({
          current_password: viewer.json.temporary_password,
          new_password: 'VizitatorNou!2026',
        }),
        cookie: first.cookie,
      }),
      200,
    );
    const login = must(
      await site(
        frizeriaHost,
        '/api/auth/login',
        send({ username: 'frizeria.viewer', password: 'VizitatorNou!2026' }),
      ),
      200,
    );
    assert.equal(login.json.user.permissions.includes('content'), false);
    const fresh = login.cookie;

    // The branding is what a dashboard needs before login completes; content and
    // integrations are refused by the server, not hidden by the UI.
    must(await site(frizeriaHost, '/api/portal/branding', { cookie: fresh }), 200);
    must(await site(frizeriaHost, '/api/portal/content', { cookie: fresh }), 403);
    must(await site(frizeriaHost, '/api/portal/integrations', { cookie: fresh }), 403);
  });

  await t.test('integrări: secretele nu apar în niciun răspuns', async () => {
    const created = must(
      await site(frizeriaHost, '/api/portal/integrations/saga', {
        ...put({
          label: 'SAGA contabilitate',
          capabilities: ['invoices.issue', 'invoices.export'],
          config: { environment: 'test', series: 'FCT' },
          secret: 'cheie-secreta-saga-2026',
        }),
        cookie: frizeriaCookie,
      }),
      201,
    );
    const body = JSON.stringify(created.json);
    assert.equal(body.includes('cheie-secreta-saga-2026'), false);
    assert.equal(body.includes('enc:v1'), false);
    assert.equal(created.json.integration.secret.configured, true);
    assert.equal(created.json.integration.secret.hint, '2026');
    assert.equal(created.json.integration.status, 'configured');
    assert.deepEqual(created.json.integration.capabilities, [
      'invoices.issue',
      'invoices.export',
    ]);

    // The list never carries the cipher either.
    const list = must(
      await site(frizeriaHost, '/api/portal/integrations', { cookie: frizeriaCookie }),
      200,
    );
    assert.equal(list.contents.includes('enc:v1'), false);
    assert.equal(list.contents.includes('cheie-secreta-saga-2026'), false);

    // A field that looks like a credential cannot be smuggled into `config`.
    must(
      await site(frizeriaHost, '/api/portal/integrations/awb', {
        ...put({ config: { api_key: 'x' }, secret: 'alt-secret-lung-2026' }),
        cookie: frizeriaCookie,
      }),
      400,
    );
    // An unknown provider is refused, not stored as free text.
    must(
      await site(frizeriaHost, '/api/portal/integrations/necunoscut', {
        ...put({ secret: 'x-secret-lung-2026' }),
        cookie: frizeriaCookie,
      }),
      400,
    );
    // A client account cannot activate an integration with no secret.
    must(
      await site(frizeriaHost, '/api/portal/integrations/oblio', {
        ...put({ status: 'active' }),
        cookie: frizeriaCookie,
      }),
      409,
    );
    // Only an agency session may read a secret back; this is a client session.
    must(
      await site(frizeriaHost, '/api/portal/integrations/saga/secret', {
        method: 'POST',
        cookie: frizeriaCookie,
      }),
      403,
    );
    // The CMS payload and the public API never mention the integration.
    const content = must(
      await site(frizeriaHost, '/api/portal/content', { cookie: frizeriaCookie }),
      200,
    ).contents;
    assert.equal(/saga|cheie-secreta|enc:v1/i.test(content), false);
    const publicContent = must(
      await api(`/api/content?site=${frizeriaHost}`),
      200,
    ).contents;
    assert.equal(/saga|cheie-secreta|enc:v1|integrations/i.test(publicContent), false);

    // Another site does not see it at all.
    const other = must(
      await site(fitoplantHost, '/api/portal/integrations', { cookie: fitoplantCookie }),
      200,
    ).json;
    assert.deepEqual(other.integrations, []);
  });

  await t.test('site-ul A nu poate citi sau scrie datele site-ului B', async () => {
    // Content: the host decides the tenant, so a cookie from A on B is useless.
    must(
      await site(fitoplantHost, '/api/portal/content', { cookie: frizeriaCookie }),
      401,
    );
    // B writes its own content, then A tries to reach it.
    const bFirst = must(
      await site(fitoplantHost, '/api/portal/content', { cookie: fitoplantCookie }),
      200,
    ).json;
    must(
      await site(fitoplantHost, '/api/portal/content', {
        ...put({
          revision: bFirst.revision,
          content: { siteName: 'FITOPLANT ROMBAN', heroTitle: 'Răsaduri de România' },
        }),
        cookie: fitoplantCookie,
      }),
      200,
    );
    must(
      await site(fitoplantHost, '/api/portal/content', {
        ...put({ revision: bFirst.revision, content: { heroTitle: 'Suprascris de A' } }),
        cookie: frizeriaCookie,
      }),
      401,
    );
    const b = must(
      await site(fitoplantHost, '/api/portal/content', { cookie: fitoplantCookie }),
      200,
    ).json;
    assert.equal(b.content.siteName, 'FITOPLANT ROMBAN');
    assert.equal(b.content.heroTitle, 'Răsaduri de România');
    assert.notEqual(b.content.heroTitle, 'Suprascris de A');
  });

  await t.test('SSO: linkul deschide site-ul corect, fără token în URL', async () => {
    // The agency signs an SSO token for the frizeria site only.
    const { createHmac } = await import('node:crypto');
    const secret = 'local-fixture-master-secret-0123456789abcdef';
    const sign = (payload) => {
      const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
      const signature = createHmac('sha256', secret).update(body).digest('base64url');
      return `${body}.${signature}`;
    };
    const token = sign({
      domain: frizeriaHost,
      role: 'super_admin',
      exp: Date.now() + 60_000,
      site_id: frizeria.id,
      jti: 'test',
    });

    // A browser landing on /api/sso is redirected to /admin without the token.
    const redeemed = must(
      await site(frizeriaHost, `/api/sso?vllora_token=${token}`, {
        headers: { Accept: 'text/html' },
      }),
      302,
    );
    assert.equal(redeemed.headers.get('location'), '/admin');
    assert.equal(redeemed.headers.get('location').includes('vllora_token'), false);
    const agencyCookie = redeemed.cookie;
    assert.ok(agencyCookie);

    // The agency session works on the site it was issued for...
    const branding = must(
      await site(frizeriaHost, '/api/portal/branding', { cookie: agencyCookie }),
      200,
    ).json;
    assert.equal(branding.name, 'Frizeria T.A.');
    // ...it is not asked to change the site's password...
    const me = must(
      await site(frizeriaHost, '/api/auth/me', { cookie: agencyCookie }),
      200,
    ).json;
    assert.equal(me.must_change_password, false);
    assert.equal(me.access, 'agency');
    // ...and it is useless on the other site.
    must(
      await site(fitoplantHost, '/api/portal/branding', { cookie: agencyCookie }),
      401,
    );

    // A token for the other site cannot be redeemed here, even with a valid
    // signature: the payload names the site it was issued for.
    const wrongSite = sign({
      domain: fitoplantHost,
      role: 'super_admin',
      exp: Date.now() + 60_000,
      site_id: fitoplant.id,
      jti: 'test2',
    });
    must(
      await site(frizeriaHost, `/api/sso?vllora_token=${wrongSite}`, {
        headers: { Accept: 'text/html' },
      }),
      401,
    );
    // A token whose signature was altered is refused as well.
    const [body, signature] = token.split('.');
    must(
      await site(frizeriaHost, `/api/sso?vllora_token=${body}.${signature.slice(0, -2)}aa`, {
        headers: { Accept: 'text/html' },
      }),
      401,
    );
  });
});
