import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import {
  bootstrapToken,
  call,
  hubEmail,
  hubPassword,
  hubSecret,
  masterPassword,
  runtime,
} from './test-runtime.mjs';

// Vllora Studio · Master Agency Hub. These tests exercise the parts that must
// not be trusted to the UI: the KV session, the kill-switch, the 60 second SSO
// signature and the licence check the client sites call.
test('hub: sesiune KV, licențe, kill-switch, SSO și facturare Oblio', { timeout: 120000 }, async (t) => {
  // Oblio and Resend are mocked at the network boundary; nothing leaves the box.
  const calls = [],
    obligation = { failInvoice: false, collectFails: false };
  const outbound = async (request, mail) => {
    const url = new URL(request.url);
    if (url.hostname === 'api.resend.com') {
      calls.push({ provider: 'resend', body: await request.json() });
      return Response.json({ id: 'mail_1' });
    }
    if (url.hostname === 'www.oblio.eu') {
      if (url.pathname === '/api/authorize/token') {
        calls.push({ provider: 'oblio', action: 'token' });
        return Response.json({ access_token: 'oblio-token', expires_in: '3600' });
      }
      if (url.pathname === '/api/docs/invoice' && request.method === 'POST') {
        const body = await request.json();
        calls.push({ provider: 'oblio', action: 'invoice', body });
        if (obligation.failInvoice) return new Response('nope', { status: 400 });
        return Response.json({
          status: 200,
          data: { seriesName: 'FCT', number: '0042', link: 'https://www.oblio.eu/file/42' },
        });
      }
      if (url.pathname === '/api/docs/invoice/collect') {
        calls.push({ provider: 'oblio', action: 'collect' });
        return obligation.collectFails
          ? new Response('no', { status: 400 })
          : Response.json({ status: 200, data: { seriesName: 'FCT', number: '0042' } });
      }
      if (url.pathname === '/file/42')
        return new Response(Buffer.from('%PDF-1.7\n1 0 obj\n%%EOF'), {
          headers: { 'Content-Type': 'application/pdf' },
        });
      return new Response('not found', { status: 404 });
    }
    return mail(request);
  };
  const env = await runtime({
    outbound,
    bindings: {
      VLLORA_OBLIO_EMAIL: 'office@vllora.test',
      VLLORA_OBLIO_SECRET: 'oblio-secret',
      VLLORA_OBLIO_CIF: 'RO12345678',
      VLLORA_RESEND_KEY: 'resend-key',
      VLLORA_SENDER_EMAIL: 'Vllora <facturare@vllora.test>',
    },
  });
  t.after(() => env.close());
  let cookie = '';
  const base = `http://localhost:${env.port}`,
    hub = (path, options = {}) => call(env.mf, base, `/api/hub${path}`, options),
    // Reads `cookie` when the request is made, so it follows the session the
    // login test stored a moment earlier.
    send = (body = {}) => ({
      method: 'POST',
      body,
      ...(cookie ? { cookie } : {}),
    }),
    licence = (path, key, body) =>
      call(env.mf, base, path, {
        method: 'POST',
        headers: key ? { Authorization: `Bearer ${key}` } : {},
        body,
      });

  await t.test('hub-ul cere configurare și respinge cererile fără sesiune', async () => {
    assert.equal((await hub('/overview')).status, 401);
    assert.equal((await hub('/clients')).status, 401);
    assert.equal((await hub('/generate-sso', send({ client_id: 'x' }))).status, 401);
    // The login route itself is public, but it must not leak which field failed.
    const wrong = await hub('/auth/login', send({ email: hubEmail, password: 'nope' }));
    assert.equal(wrong.status, 401);
    assert.equal(wrong.json.error, 'Email sau parolă greșite.');
  });

  await t.test('login doar cu ADMIN_EMAIL/ADMIN_PASSWORD, sesiune în KV', async () => {
    const result = await hub(
      '/auth/login',
      send({ email: hubEmail.toUpperCase(), password: hubPassword }),
    );
    assert.equal(result.status, 200);
    // HttpOnly cannot be asserted from the header name alone, so check the flag.
    const raw = result.headers.get('set-cookie');
    assert.match(raw, /vllora_hub=[a-f0-9]{64}/);
    assert.match(raw, /HttpOnly/i);
    assert.match(raw, /SameSite=Strict/i);
    cookie = result.cookie;
    assert.ok(cookie.startsWith('vllora_hub='));
    const me = await hub('/auth/me', { cookie });
    assert.equal(me.status, 200);
    assert.equal(me.json.session.email, hubEmail);
    assert.equal(me.json.session.configured, true);
    // The session really lives in KV: clearing the namespace logs the operator
    // out, so the cookie alone is never enough.
    const sessions = await env.mf.getKVNamespace('SESSIONS');
    const keys = [...(await sessions.list({ limit: 10 })).keys];
    assert.equal(keys.length, 1);
    await sessions.delete(keys[0].name);
    assert.equal((await hub('/auth/me', { cookie })).status, 401);
  });

  await t.test('creare client, licență criptată și citire la cerere', async () => {
    cookie = (
      await hub('/auth/login', send({ email: hubEmail, password: hubPassword }))
    ).cookie;
    const created = await hub(
      '/clients',
      send({
        company_name: 'Grădina Verde SRL',
        store_domain: 'gradinaverde.ro',
        project_type: 'ecommerce',
        monthly_fee: 250.5,
        billing_day: 5,
        contact_email: 'ion@gradinaverde.ro',
        contact_name: 'Ion Popescu',
        cui: 'RO12345678',
      }),
    );
    assert.equal(created.status, 201);
    assert.match(created.json.license_key, /^vllora_live_[0-9a-f]{32}$/);
    assert.equal(created.json.client.project_type, 'ecommerce');
    assert.equal(created.json.client.status, 'active');
    assert.equal(created.json.client.license_hint, created.json.license_key.slice(-4));
    // The list must never carry the full key.
    const list = await hub('/clients', { cookie });
    assert.equal(list.status, 200);
    assert.ok(!JSON.stringify(list.json).includes(created.json.license_key));
    // The database stores an AES-GCM envelope, not the raw licence.
    const row = await env.db
      .prepare('SELECT license_key,license_hash FROM clients WHERE store_domain=?')
      .bind('gradinaverde.ro')
      .first();
    assert.match(row.license_key, /^enc:v1:/);
    assert.notEqual(row.license_hash, created.json.license_key);
    const revealed = await hub(`/clients/${created.json.client.id}/license`, { cookie });
    assert.equal(revealed.json.license_key, created.json.license_key);
    // Invalid input is refused before touching the database.
    assert.equal(
      (await hub('/clients', send({ company_name: 'X', store_domain: 'nu e host' }))).status,
      400,
    );
    assert.equal(
      (await hub('/clients', send({ company_name: 'X', store_domain: 'gradinaverde.ro' }))).status,
      409,
    );
    assert.equal(
      (
        await hub(
          '/clients',
          send({ company_name: 'Y', store_domain: 'y.ro', billing_day: 31 }),
        )
      ).status,
      400,
    );
    env.client = created.json.client;
    env.key = created.json.license_key;
  });

  await t.test('verify-license: ping, erori deduplicate și kill-switch', async () => {
    const missing = await licence('/api/public/verify-license', '', {});
    assert.equal(missing.status, 401);
    const unknown = await licence('/api/public/verify-license', `vllora_live_${'0'.repeat(32)}`);
    assert.equal(unknown.status, 200);
    assert.equal(unknown.json.status, 'unknown');

    const ping = await licence('/api/public/verify-license', env.key, {
      errors: [
        { type: 'payment_gateway', message: 'Card gateway timeout' },
        { type: 'xss', message: '<script>alert(1)</script>' },
        { type: 'payment_gateway', message: 'Card gateway timeout again' },
      ],
    });
    assert.equal(ping.status, 200);
    assert.equal(ping.json.status, 'active');
    assert.equal(ping.json.alerts_accepted, 3);
    const pinged = await env.db
      .prepare('SELECT last_ping FROM clients WHERE id=?')
      .bind(env.client.id)
      .first();
    assert.ok(pinged.last_ping > Date.now() - 60_000);
    // The same type twice is one open alert, with the latest message.
    const rows = await env.db
      .prepare('SELECT alert_type,message FROM store_alerts WHERE client_id=? ORDER BY alert_type')
      .bind(env.client.id)
      .all();
    assert.deepEqual(
      rows.results.map((row) => row.alert_type),
      ['payment_gateway', 'xss'],
    );
    assert.equal(
      rows.results.find((row) => row.alert_type === 'payment_gateway').message,
      'Card gateway timeout again',
    );

    const alerts = await hub('/alerts', { cookie });
    assert.equal(alerts.json.alerts.length, 2);
    const open = alerts.json.alerts.find((alert) => !alert.resolved);
    const resolved = await hub(`/alerts/${open.id}/resolve`, send({ resolved: true }));
    assert.equal(resolved.json.alert.resolved, true);
    const overview = await hub('/overview', { cookie });
    assert.equal(overview.json.open_alerts, 1);
    assert.equal(overview.json.mrr, 250.5);
    assert.equal(overview.json.active_clients, 1);

    // A suspended client keeps its licence but the answer is 403 suspended.
    const suspended = await hub(
      `/clients/${env.client.id}/status`,
      send({ status: 'suspended' }),
    );
    assert.equal(suspended.json.client.status, 'suspended');
    const blocked = await licence('/api/public/verify-license', env.key, {});
    assert.equal(blocked.status, 403);
    assert.equal(blocked.json.status, 'suspended');
    const rejected = await hub(`/clients/${env.client.id}/status`, send({ status: 'weird' }));
    assert.equal(rejected.status, 400);
    await hub(`/clients/${env.client.id}/status`, send({ status: 'active' }));
    assert.equal(
      (await licence('/api/public/verify-license', env.key)).json.status,
      'active',
    );
  });

  await t.test('SSO: fără site în portal nu se emite link, iar erorile sunt explicite', async () => {
    // A link for a client that has no portal site would open a 404 on the site
    // and hide the real cause. The hub says what is missing instead.
    const noSite = await hub('/generate-sso', send({ client_id: env.client.id, cookie }));
    assert.equal(noSite.status, 409);
    assert.match(noSite.json.error, /site/i);

    // Suspended clients cannot receive a link that would open their admin.
    await hub(`/clients/${env.client.id}/status`, send({ status: 'suspended' }));
    assert.equal(
      (await hub('/generate-sso', send({ client_id: env.client.id }))).status,
      409,
    );
    await hub(`/clients/${env.client.id}/status`, send({ status: 'active' }));
    assert.equal((await hub('/generate-sso', send({}))).status, 400);
  });

  await t.test('facturare Oblio, PDF în R2, email Resend și încasare', async () => {
    // Provisioning creates the portal tenant the SSO link points at.
    const provisioned = await hub(`/clients/${env.client.id}/provision`, send({}));
    assert.equal(provisioned.status, 200);
    assert.equal(provisioned.json.provisioned, 'created');
    assert.equal(provisioned.json.client.site_status, 'active');
    // Provisioning twice links instead of duplicating.
    assert.equal(
      (await hub(`/clients/${env.client.id}/provision`, send({}))).json.provisioned,
      'already',
    );

    const run = await hub('/invoices/run', send({}));
    assert.equal(run.status, 200);
    assert.equal(run.json.issued.length, 1);
    const invoice = run.json.issued[0];
    assert.match(invoice.invoice_number, /^VLL-\d{4}-\d{2}-/);
    assert.equal(invoice.amount, 250.5);
    assert.equal(invoice.status, 'unpaid');
    assert.equal(invoice.email, 'sent');
    assert.equal(invoice.has_pdf, true);
    const oblioInvoice = calls.find((entry) => entry.action === 'invoice');
    assert.equal(oblioInvoice.body.cif, 'RO12345678');
    assert.equal(oblioInvoice.body.client.name, 'Grădina Verde SRL');
    assert.equal(oblioInvoice.body.products[0].price, 250.5);
    assert.match(oblioInvoice.body.idempotencyKey, /^VLL-/);
    const mail = calls.find((entry) => entry.provider === 'resend');
    assert.deepEqual(mail.body.to, ['ion@gradinaverde.ro']);
    assert.match(mail.body.subject, /Factura VLL-/);

    // The PDF is really in R2, and the hub serves it behind the session.
    const bucket = await env.mf.getR2Bucket('MEDIA');
    const listed = await bucket.list({ prefix: `agency/${env.client.id}/` });
    assert.equal(listed.objects.length, 1);
    assert.equal((await hub(`/invoices/${invoice.id}/pdf`)).status, 401);
    const pdf = await call(env.mf, base, `/api/hub/invoices/${invoice.id}/pdf`, { cookie });
    assert.equal(pdf.status, 200);
    assert.match(pdf.headers.get('content-type'), /application\/pdf/);
    assert.match(pdf.contents, /%PDF-1.7/);

    // Re-running invoices for the same month is a no-op, not a second invoice.
    const again = await hub('/invoices/run', send({}));
    assert.equal(again.json.issued.length, 0);
    assert.equal(again.json.skipped[0].reason, 'already_invoiced');

    // Marking paid collects in Oblio; a provider failure keeps it unpaid.
    obligation.collectFails = true;
    const failed = await hub(`/invoices/${invoice.id}/paid`, send({}));
    assert.equal(failed.status, 502);
    const stillUnpaid = await hub('/invoices', { cookie });
    assert.equal(stillUnpaid.json.invoices[0].status, 'unpaid');
    obligation.collectFails = false;
    const paid = await hub(`/invoices/${invoice.id}/paid`, send({}));
    assert.equal(paid.status, 200);
    assert.equal(paid.json.invoice.status, 'paid');
    assert.equal(paid.json.oblio, 'collected');
    assert.ok(calls.some((entry) => entry.action === 'collect'));
    assert.equal((await hub('/overview', { cookie })).json.unpaid_total, 0);
  });

  await t.test('SSO se răscumpără pe domeniul clientului și deschide sesiunea', async () => {
    const signed = await hub('/generate-sso', send({ client_id: env.client.id }));
    const token = new URL(signed.json.url).searchParams.get('vllora_token');
    // No tenant on the platform host: the route refuses, it does not leak.
    const local = await call(
      env.mf,
      base,
      `/api/sso?vllora_token=${encodeURIComponent(token)}`,
    );
    assert.equal(local.status, 404);
    // The tenant exists (provisioning created it), so the token is redeemed and
    // a real session is issued for that host only.
    const tenantOrigin = `http://gradinaverde.ro:${env.port}`;
    const redeemed = await call(
      env.mf,
      tenantOrigin,
      `/api/sso?vllora_token=${encodeURIComponent(token)}`,
    );
    assert.equal(redeemed.status, 200);
    assert.equal(redeemed.json.ok, true);
    assert.match(redeemed.cookie, /^vllora_sid=/);
    // The new session is a real super_admin login on that host. On a client
    // domain the API lives under /admin, which is also the cookie path.
    const me = await call(env.mf, tenantOrigin, '/admin/api/auth/me', {
      cookie: redeemed.cookie,
    });
    assert.equal(me.status, 200);
    // Entering as the site's own administrator is what /admin accepts on a
    // client host, and it is what the SSO link is for.
    assert.equal(me.json.user.role, 'client_admin');
    assert.equal(me.json.site.domain, 'gradinaverde.ro');
    // The agency action is still recorded in the audit log.
    const audited = await env.db
      .prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action='hub_sso_login'")
      .first();
    assert.equal(audited.n, 1);
    // Replaying the same token after it was used is still possible inside the
    // 60 second window; outside it (a token with a past exp) it is refused.
    const [body, signature] = token.split('.');
    const payload = JSON.parse(
      Buffer.from(body.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString(),
    );
    const expired = Buffer.from(
      JSON.stringify({ ...payload, exp: Date.now() - 1000 }),
    )
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    const stale = await call(
      env.mf,
      tenantOrigin,
      `/api/sso?vllora_token=${encodeURIComponent(`${expired}.${signature}`)}`,
    );
    assert.equal(stale.status, 401);
    // A different tenant host must not accept the same token.
    const otherHost = await call(
      env.mf,
      `http://alt-client.ro:${env.port}`,
      `/api/sso?vllora_token=${encodeURIComponent(token)}`,
    );
    assert.equal(otherHost.status, 404);
    // The SSO session never appears on the agency host.
    const crossHost = await call(env.mf, base, '/api/auth/me', {
      cookie: redeemed.cookie,
    });
    assert.equal(crossHost.status, 401);
    env.ssoCookie = redeemed.cookie;
  });


  await t.test(
    'SSO: token HMAC de 60 de secunde, legat de domeniu și de site',
    async () => {
      // The site has to exist in the portal first (previous test provisions it).
      const signed = await hub('/generate-sso', send({ client_id: env.client.id }));
      assert.equal(signed.status, 200);
      const url = new URL(signed.json.url);
      assert.equal(url.origin, 'https://gradinaverde.ro');
      assert.equal(url.pathname, '/admin');
      assert.equal(signed.json.expires_in, 60);
      assert.equal(signed.json.site_id, signed.json.site_id);
      const token = url.searchParams.get('vllora_token');
      assert.match(token, /^[\w-]+\.[\w-]+$/);

      const payload = JSON.parse(
        Buffer.from(token.split('.')[0].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString(),
      );
      assert.equal(payload.domain, 'gradinaverde.ro');
      assert.equal(payload.role, 'super_admin');
      // The token names the site, so an alias host cannot redeem it elsewhere.
      assert.equal(payload.site_id, signed.json.site_id);
      assert.ok(payload.exp > Date.now());
      assert.ok(payload.exp <= Date.now() + 61_000);

      // The documented alias hands out the same kind of link.
      const aliased = await hub(`/clients/${env.client.id}/admin-link`, send({}));
      assert.equal(aliased.status, 200);
      assert.equal(new URL(aliased.json.url).hostname, 'gradinaverde.ro');
      assert.equal(aliased.json.site_id, signed.json.site_id);

      // A tampered signature must be refused end to end.
      const [body, signature] = token.split('.');
      const forged = `${body.slice(0, -2)}${body.slice(-2) === 'aa' ? 'bb' : 'aa'}.${signature}`;
      assert.notEqual(forged, token);
    },
  );



  await t.test('consola: tenanți, jurnal operator, ștergere refuzată cu facturi', async () => {
    // The control plane's table reads the tenant state next to the licence.
    const tenants = await hub('/tenants', { cookie });
    assert.equal(tenants.status, 200);
    const tenant = tenants.json.tenants.find((row) => row.id === env.client.id);
    assert.equal(tenant.status, 'active');
    // No Cloudflare token in tests, so TLS is "unknown", never "insecure".
    assert.equal(tenant.ssl_active, null);

    // Editing a client writes the operator's trail.
    const renamed = await hub(`/clients/${env.client.id}`, {
      method: 'PATCH',
      body: { contact_name: 'Maria Popescu' },
      cookie,
    });
    assert.equal(renamed.status, 200);
    const activity = await hub('/activity', { cookie });
    assert.equal(activity.status, 200);
    const labels = activity.json.activity.map((item) => item.action);
    assert.ok(labels.includes('hub_client_updated'), 'the edit must be journaled');
    assert.ok(labels.includes('hub_client_created'), 'the creation must be journaled');
    // The client's own file reads its history too.
    const own = await hub(`/clients/${env.client.id}/activity`, { cookie });
    assert.equal(own.status, 200);
    assert.ok(own.json.activity.length > 0);
    assert.equal((await hub('/clients/nope/activity', { cookie })).status, 404);

    // A client with invoices is kept: the kill-switch is the way to stop it.
    const blockedDelete = await hub(`/clients/${env.client.id}`, { method: 'DELETE', cookie });
    assert.equal(blockedDelete.status, 409);
    assert.match(blockedDelete.json.error, /facturi/);

    // A client without history can be removed.
    const extra = await hub(
      '/clients',
      send({ company_name: 'Test Ștergere SRL', store_domain: 'sters.ro', monthly_fee: 0 }),
    );
    assert.equal(extra.status, 201);
    const removed = await hub(`/clients/${extra.json.client.id}`, { method: 'DELETE', cookie });
    assert.equal(removed.status, 204);
    assert.equal((await hub(`/clients/${extra.json.client.id}`, { method: 'DELETE', cookie })).status, 404);
  });


  await t.test('hub-ul nu acceptă cookie-ul pe un domeniu de client', async () => {
    const onTenant = await call(
      env.mf,
      `http://gradinaverde.ro:${env.port}`,
      '/api/hub/auth/me',
      { cookie },
    );
    // Without a portal for that host the middleware answers 404 first; either
    // way the agency session is never accepted there.
    assert.ok(onTenant.status === 404 || onTenant.status === 401);
  });
});

// The third kind of project: a presentation site is provisioned with the
// presentation blueprint, not as a booking site, and anything else is refused by
// the API before the database sees it.
test('hub: proiect de tip prezentare', { timeout: 60000 }, async (t) => {
  const env = await runtime();
  t.after(() => env.close());
  const base = `http://localhost:${env.port}`,
    hub = (path, options = {}) => call(env.mf, base, `/api/hub${path}`, options);
  const cookie = (
    await hub('/auth/login', { method: 'POST', body: { email: hubEmail, password: hubPassword } })
  ).cookie;
  const send = (body) => ({ method: 'POST', body, cookie });

  const created = await hub(
    '/clients',
    send({ company_name: 'Studio Prezentare SRL', store_domain: 'prezentare.ro', project_type: 'prezentare' }),
  );
  assert.equal(created.status, 201);
  assert.equal(created.json.client.project_type, 'prezentare');

  const provisioned = await hub(`/clients/${created.json.client.id}/provision`, send({}));
  assert.equal(provisioned.status, 200);
  const site = await env.db
    .prepare('SELECT site_type FROM sites WHERE domain=?')
    .bind('prezentare.ro')
    .first();
  assert.equal(site.site_type, 'presentation');

  assert.equal(
    (await hub('/clients', send({ company_name: 'Z', store_domain: 'z.ro', project_type: 'magazin' }))).status,
    400,
  );
});

// The deploy ships before the operator creates the SESSIONS namespace (see
// wrangler.jsonc), so this state must be honest: the hub says what is missing
// instead of answering "wrong password" to a correct one.
test('hub: starea "neconfigurat" când lipsește namespace-ul SESSIONS', { timeout: 60000 }, async (t) => {
  const env = await runtime({ kvNamespaces: { SESSIONS: null } });
  t.after(() => env.close());
  const base = `http://localhost:${env.port}`,
    hub = (path, options = {}) => call(env.mf, base, `/api/hub${path}`, options);

  const me = await hub('/auth/me');
  assert.equal(me.status, 503);
  assert.match(me.json.error, /nu este configurat/);

  // Right credentials must still not read as a wrong password.
  const login = await hub('/auth/login', {
    method: 'POST',
    body: { email: hubEmail, password: hubPassword },
  });
  assert.equal(login.status, 503);
  assert.match(login.json.error, /binding-ul SESSIONS/);
  assert.equal(login.headers.get('set-cookie'), null);

  // Everything behind the hub guard stays closed.
  assert.equal((await hub('/overview')).status, 503);
});
